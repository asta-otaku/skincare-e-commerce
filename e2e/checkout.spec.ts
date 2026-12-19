import { test, expect, addPdpItemToCart } from "./fixtures"
import type { Page, Route } from "@playwright/test"
import { PRIVATE_CODE_MESSAGES as PRIVATE } from "../lib/private-codes"

/** Puts one item in the local cart through the real UI, then opens checkout. */
async function checkoutWithItem(page: Page) {
  // Waits for hydration before clicking (a click on server markup is lost under CPU load).
  await addPdpItemToCart(page)
  await page.goto("/checkout")
  await expect(page.getByRole("heading", { level: 2, name: "Shipping" })).toBeVisible()
}

/** Delivery quote for a Lagos address (mock mode has no GIG credentials). */
async function mockLagosQuote(page: Page) {
  await page.route("**/api/shipping/quote", (route: Route) =>
    route.fulfill({
      json: {
        zone: "gig",
        saleActive: false,
        free: false,
        options: [{ id: "gig:4:540", serviceCentreName: "Ikeja Terminal", address: "1 Ikeja Road", priceNgn: 3500 }],
      },
    }),
  )
}

/** No test may ever create an order. */
async function forbidOrders(page: Page) {
  const attempts: string[] = []
  await page.route("**/api/orders**", (route: Route) => {
    attempts.push(route.request().url())
    return route.abort()
  })
  return attempts
}

/** The shipping step filled in for a Lagos address (needs mockLagosQuote). */
async function fillLagosShipping(page: Page, email = "ada@example.test") {
  await page.getByLabel("First name").fill("Ada")
  await page.getByLabel("Last name").fill("Test")
  await page.getByLabel("Email").first().fill(email)
  await page.getByLabel(/^Address/).fill("1 Test Street")
  await page.getByLabel(/State/).selectOption({ label: "Lagos" })
  await page.getByLabel(/City/).selectOption({ label: "Ikeja" })
}

/**
 * /api/promo answers for two private codes made for ada@example.test (the server decides this
 * from the database; here it is stubbed): HS-COLLECT1 can collect, HS-NOCOLL01 only gets
 * the discount and direct payment, HS-FREE0001 takes everything off and can collect. Returns
 * the requests it saw.
 */
async function stubPrivateCodes(page: Page) {
  const seen: { code: string; email?: string }[] = []
  const collect: Record<string, boolean> = { "HS-COLLECT1": true, "HS-NOCOLL01": false, "HS-FREE0001": true }
  await page.route("**/api/promo", async route => {
    const body = route.request().postDataJSON() as { code: string; email?: string }
    seen.push(body)
    if (!(body.code in collect)) return route.fulfill({ json: { valid: false, message: PRIVATE.invalidCode } })
    if (!body.email) return route.fulfill({ json: { valid: false, message: PRIVATE.needEmail } })
    if (body.email !== "ada@example.test") return route.fulfill({ json: { valid: false, message: PRIVATE.invalidCode } })
    return route.fulfill({
      json: { valid: true, code: body.code, kind: "private", collect: collect[body.code], discount_pct: body.code === "HS-FREE0001" ? 100 : 10, discount_ngn: 0 },
    })
  })
  return seen
}

/** The value of a row ("Total", "Delivery") in the order summary. */
function summaryValue(page: Page, label: string) {
  return page
    .getByRole("complementary", { name: "Order summary" })
    .locator("div")
    .filter({ has: page.locator(":scope > span", { hasText: new RegExp(`^${label}$`) }) })
    .last()
    .locator(":scope > span")
    .nth(1)
}

/** The settled total as a number (the screen reader copy, not the rolling digits). */
const summaryTotal = async (page: Page) =>
  Number(((await summaryValue(page, "Total").locator(".sr-only").textContent()) ?? "").replace(/\D/g, ""))

test.describe("checkout", () => {
  test("empty cart shows the empty state, not the form", async ({ page }) => {
    await page.goto("/checkout")
    await expect(page.getByRole("heading", { level: 1, name: "Your cart is empty" })).toBeVisible()
    await expect(page.getByRole("link", { name: "Shop now" })).toBeVisible()
  })

  test("shipping form: labelled required fields block an incomplete form", async ({ page }) => {
    const orders = await forbidOrders(page)
    await mockLagosQuote(page)
    await checkoutWithItem(page)

    const required = ["First name", "Last name", "Email", "Address", "City", "State"]
    for (const label of required) {
      await expect(page.getByLabel(label, { exact: false }).first()).toHaveAttribute("required", "")
    }
    await expect(page.getByLabel("Postal code (optional)")).not.toHaveAttribute("required", "")
    await expect(page.getByLabel("Email").first()).toHaveAttribute("autocomplete", "email")
    await expect(page.getByLabel(/^Address/)).toHaveAttribute("autocomplete", "address-line1")

    const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Shipping" }) })
    expect(await form.evaluate((f: HTMLFormElement) => f.checkValidity())).toBe(false)

    await page.getByLabel("First name").fill("Ada")
    await page.getByLabel("Last name").fill("Test")
    await page.getByLabel("Email").first().fill("not-an-email")
    expect(await page.getByLabel("Email").first().evaluate((i: HTMLInputElement) => i.validity.typeMismatch)).toBe(true)
    await page.getByLabel("Email").first().fill("ada@example.test")
    await page.getByLabel(/^Address/).fill("1 Test Street")
    // State and city are cascading dropdowns (offline geo data, served locally in mock mode).
    await page.getByLabel(/State/).selectOption({ label: "Lagos" })
    await page.getByLabel(/City/).selectOption({ label: "Ikeja" })
    expect(await form.evaluate((f: HTMLFormElement) => f.checkValidity())).toBe(true)

    // Mock mode reads stock from the mock catalogue, so a valid cart can continue.
    await expect(page.getByRole("button", { name: "Continue to payment" })).toBeEnabled()
    expect(orders).toEqual([])
  })

  test("promo UI: one promo code plus one rewards code, a second of a kind replaces the first", async ({ page }) => {
    const orders = await forbidOrders(page)
    // /api/promo answers are stubbed: mock mode has no promo table.
    await page.route("**/api/promo", async route => {
      const { code } = route.request().postDataJSON() as { code: string }
      const reward = code.startsWith("RWD-")
      await route.fulfill({
        json: { valid: true, code, kind: reward ? "reward" : "promo", discount_pct: reward ? 0 : 10, discount_ngn: reward ? 500 : 0 },
      })
    })
    await checkoutWithItem(page)
    const summary = page.getByRole("complementary", { name: "Order summary" })
    const input = summary.getByLabel("Promo code")
    const applied = summary.getByRole("list", { name: "Applied codes" })

    const apply = async (code: string) => {
      await input.fill(code)
      await summary.getByRole("button", { name: "Apply" }).click()
    }

    await apply("SAVE10")
    await expect(applied.getByRole("listitem")).toHaveCount(1)
    await apply("SAVE20")
    await expect(summary.getByText("SAVE20 replaced SAVE10")).toBeVisible()
    await expect(applied.getByRole("listitem")).toHaveCount(1)
    await expect(applied).toContainText("SAVE20")

    await apply("RWD-AAA")
    await expect(applied.getByRole("listitem")).toHaveCount(2)
    await apply("RWD-BBB")
    await expect(summary.getByText(/RWD-BBB replaced RWD-AAA/)).toBeVisible()
    await expect(applied.getByRole("listitem")).toHaveCount(2)
    await expect(applied).toContainText("RWD-BBB")
    await expect(applied).not.toContainText("RWD-AAA")
    await expect(applied).toContainText("SAVE20")

    await expect(summary.getByText("One promo code and one rewards code per order.")).toBeVisible()
    expect(orders).toEqual([])
  })
  test("collect from HAYDA SKINCo.: only a collect code offers it, with no delivery fee", async ({ page }) => {
    const orders = await forbidOrders(page)
    await mockLagosQuote(page)
    const promos = await stubPrivateCodes(page)
    await checkoutWithItem(page)
    await fillLagosShipping(page)
    const summary = page.getByRole("complementary", { name: "Order summary" })
    const collect = page.getByRole("radio", { name: new RegExp(PRIVATE.collectTitle.replace(".", "\\.")) })
    const apply = async (code: string) => {
      await summary.getByLabel("Promo code").fill(code)
      await summary.getByRole("button", { name: "Apply" }).click()
    }

    // Never without a code.
    await expect(page.getByRole("radio", { name: /Ikeja Terminal/ })).toBeChecked()
    await expect(collect).toHaveCount(0)

    // A private code with no collection does not offer it.
    await apply("HS-NOCOLL01")
    await expect(summary.getByRole("list", { name: "Applied codes" })).toContainText("HS-NOCOLL01")
    await expect(collect).toHaveCount(0)
    expect(promos.at(-1)).toEqual({ code: "HS-NOCOLL01", email: "ada@example.test" })

    // One that allows it does, and choosing it takes the delivery fee off the total.
    await apply("HS-COLLECT1")
    await expect(collect).toBeVisible()
    await expect(page.getByText(PRIVATE.collectDetail)).toBeVisible()
    await expect(summaryValue(page, "Delivery")).toContainText("3,500")
    const before = await summaryTotal(page)
    await collect.check()
    await expect(summaryValue(page, "Delivery")).toHaveText("Free")
    await expect.poll(() => summaryTotal(page)).toBe(before - 3500)
    await expect(page.getByRole("radio", { name: /Ikeja Terminal/ })).not.toBeChecked()

    // Changing the email drops the code: it was checked for the old one.
    await page.getByLabel("Email").first().fill("other@example.test")
    await expect(summary.getByText(PRIVATE.needEmail)).toBeVisible()
    await expect(collect).toHaveCount(0)
    await expect(summary.getByLabel("Promo code")).toHaveValue("HS-COLLECT1")
    await expect(page.getByRole("radio", { name: /Ikeja Terminal/ })).toBeChecked()
    await page.getByLabel("Email").first().fill("ada@example.test")
    await apply("HS-COLLECT1")
    await collect.check()

    // Collection carries through to the review.
    await page.getByRole("button", { name: "Continue to payment" }).click()
    await page.getByRole("button", { name: "Review order" }).click()
    await expect(page.getByRole("heading", { name: "Review your order" })).toBeVisible()
    await expect(page.getByRole("note").filter({ hasText: PRIVATE.collectDetail })).toBeVisible()
    expect(orders).toEqual([])
  })

  test("pay HAYDA SKINCo. directly: only with a private code, and no Paystack", async ({ page }) => {
    await mockLagosQuote(page)
    await stubPrivateCodes(page)
    const sent: Record<string, unknown>[] = []
    await page.route("**/api/orders", async route => {
      sent.push(route.request().postDataJSON())
      await route.fulfill({ json: { direct: true, orderId: "order-1", reference: "HAY-TEST-0001", total: 1 } })
    })
    await checkoutWithItem(page)
    await fillLagosShipping(page)
    const summary = page.getByRole("complementary", { name: "Order summary" })
    const direct = page.getByRole("radio", { name: new RegExp(PRIVATE.directTitle.replace(".", "\\.")) })

    await page.getByRole("button", { name: "Continue to payment" }).click()
    await expect(page.getByRole("heading", { level: 2, name: "Payment" })).toBeVisible()
    await expect(page.getByRole("radio", { name: /Bank transfer/ })).toBeVisible()
    await expect(direct).toHaveCount(0)

    await summary.getByLabel("Promo code").fill("HS-NOCOLL01")
    await summary.getByRole("button", { name: "Apply" }).click()
    await expect(direct).toBeVisible()
    await expect(page.getByText(PRIVATE.directDetail)).toBeVisible()
    await direct.check()
    await expect(page.getByText(/redirected to Paystack/)).toHaveCount(0)

    await page.getByRole("button", { name: "Review order" }).click()
    await expect(page.getByRole("heading", { name: "Review your order" })).toBeVisible()
    await expect(page.getByText(PRIVATE.directDetail)).toBeVisible()
    await page.getByRole("button", { name: PRIVATE.placeOrder }).click()

    await expect(page.getByRole("heading", { level: 1, name: PRIVATE.directConfirmedTitle })).toBeVisible()
    await expect(page.getByText(PRIVATE.directConfirmedBody("HAY-TEST-0001"))).toBeVisible()
    expect(page.url()).toContain("/checkout")
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ paymentMethod: "direct", promoCodes: ["HS-NOCOLL01"], deliveryOptionId: "gig:4:540" })

    // WhatsApp opens with the order number; the cart is empty.
    const whatsApp = page.getByRole("link", { name: PRIVATE.whatsAppButton })
    await expect(whatsApp).toHaveAttribute("href", /^https:\/\/wa\.me\/\d+\?text=/)
    expect(decodeURIComponent((await whatsApp.getAttribute("href")) ?? "")).toContain(PRIVATE.whatsAppText("HAY-TEST-0001"))
    await expect.poll(() => page.evaluate(() => localStorage.getItem("hayda-cart-guest-v1"))).toBeNull()
  })
  test("removing the private code takes collect and pay-directly away and falls back to card", async ({ page }) => {
    await forbidOrders(page)
    await mockLagosQuote(page)
    await stubPrivateCodes(page)
    await checkoutWithItem(page)
    await fillLagosShipping(page)
    const summary = page.getByRole("complementary", { name: "Order summary" })
    const collect = page.getByRole("radio", { name: new RegExp(PRIVATE.collectTitle.replace(".", "\\.")) })
    const direct = page.getByRole("radio", { name: new RegExp(PRIVATE.directTitle.replace(".", "\\.")) })
    const apply = async (code: string) => {
      await summary.getByLabel("Promo code").fill(code)
      await summary.getByRole("button", { name: "Apply" }).click()
    }

    // Collection chosen, then the code removed: back to the terminal.
    await apply("HS-COLLECT1")
    await collect.check()
    await summary.getByRole("button", { name: "Remove code HS-COLLECT1" }).click()
    await expect(collect).toHaveCount(0)
    await expect(page.getByRole("radio", { name: /Ikeja Terminal/ })).toBeChecked()
    await expect(summaryValue(page, "Delivery")).toContainText("3,500")

    // Direct payment chosen, then the code removed: back to card.
    await apply("HS-COLLECT1")
    await collect.check()
    await page.getByRole("button", { name: "Continue to payment" }).click()
    await direct.check()
    await expect(direct).toBeChecked()
    await summary.getByRole("button", { name: "Remove code HS-COLLECT1" }).click()
    await expect(direct).toHaveCount(0)
    await expect(page.getByRole("radio", { name: /Debit or credit card/ })).toBeChecked()

    // Back on shipping, collection did not come back with it.
    await page.getByRole("button", { name: "Back" }).click()
    await expect(collect).toHaveCount(0)
    await expect(page.getByRole("radio", { name: /Ikeja Terminal/ })).toBeChecked()
  })

  test("a private code that covers everything leaves only paying HAYDA SKINCo. directly", async ({ page }) => {
    await forbidOrders(page)
    await mockLagosQuote(page)
    await stubPrivateCodes(page)
    await checkoutWithItem(page)
    await fillLagosShipping(page)
    const summary = page.getByRole("complementary", { name: "Order summary" })
    await summary.getByLabel("Promo code").fill("HS-FREE0001")
    await summary.getByRole("button", { name: "Apply" }).click()
    await page.getByRole("radio", { name: new RegExp(PRIVATE.collectTitle.replace(".", "\\.")) }).check()
    await expect.poll(() => summaryTotal(page)).toBe(0)

    await page.getByRole("button", { name: "Continue to payment" }).click()
    await expect(page.getByText(PRIVATE.zeroTotalOnline)).toBeVisible()
    await expect(page.getByRole("radio", { name: /Debit or credit card/ })).toHaveCount(0)
    await expect(page.getByRole("radio", { name: new RegExp(PRIVATE.directTitle.replace(".", "\\.")) })).toBeChecked()
  })
})
