import { test, expect, addPdpItemToCart, PDP_PATH, SALE_ANNOUNCEMENT } from "./fixtures"
import type { Page, Route } from "@playwright/test"

/**
 * Delivery at checkout (rules: lib/delivery/rules.ts; pure rule tests: delivery-rules.spec.ts):
 *   - Oyo + an Ibadan LGA -> owner's rider (sale flat fee, or Standard/Express)
 *   - Other states        -> GIG home delivery or terminal pickup (owner's fallback price if set)
 *   - Rest of Oyo, outside Nigeria, or GIG can't price -> arranged after the order, no fee
 * Geo + quote endpoints are mocked so these are deterministic regardless of config.
 */
const NOTE = "Shipping and delivery options are shown at checkout based on your location."
// Pre-checkout pages must not promise free delivery (it depends on the address and the sale).
const FORBIDDEN = /free (standard )?(delivery|shipping)/i

type QuoteMock = (body: Record<string, unknown>) => Record<string, unknown>

async function forbidOrders(page: Page) {
  await page.route("**/api/orders**", (route: Route) => route.abort())
}

const GIG_LAGOS = {
  zone: "gig",
  saleActive: true,
  free: false,
  freeAboveNgn: 100000,
  options: [
    {
      id: "gig:4:540",
      provider: "gig",
      stationId: 4,
      stationName: "LAGOS",
      serviceCentreId: 540,
      serviceCentreName: "Ikeja Terminal",
      address: "1 Ikeja Road, Lagos",
      priceNgn: 3500,
    },
  ],
}
const IBADAN_SALE = {
  zone: "ibadan",
  saleActive: true,
  free: false,
  freeAboveNgn: 50000,
  options: [{ id: "ibadan:sale", label: "Ibadan delivery", eta: "", feeNgn: 3000 }],
}

/** Default quote mock: Ibadan LGA -> sale flat fee; rest of Oyo -> arranged after order; else GIG. */
const defaultQuote: QuoteMock = body =>
  body.lga ? IBADAN_SALE : /oyo/i.test(String(body.state)) ? { zone: "manual", free: false, freeAboveNgn: 100000 } : GIG_LAGOS

async function mockGeoAndQuote(page: Page, quote: QuoteMock = defaultQuote) {
  const quoteBodies: Record<string, unknown>[] = []
  await page.route("**/api/geo/countries", (route: Route) =>
    route.fulfill({
      json: { countries: [{ code: "NG", name: "Nigeria" }, { code: "US", name: "United States" }] },
    }),
  )
  await page.route("**/api/geo/states**", (route: Route) =>
    route.fulfill({ json: { states: [{ code: "OY", name: "Oyo" }, { code: "LA", name: "Lagos" }] } }),
  )
  await page.route("**/api/geo/cities**", (route: Route) => {
    const state = new URL(route.request().url()).searchParams.get("state")
    if (state === "OY") {
      return route.fulfill({
        json: {
          cities: ["Ogbomoso", "Oyo", "Other (not listed)"],
          ibadanLgas: [
            { lga: "Ibadan North", areas: ["Bodija", "Agodi"] },
            { lga: "Akinyele", areas: ["Moniya", "Ojoo"] },
          ],
        },
      })
    }
    return route.fulfill({ json: { cities: ["Ikeja", "Other (not listed)"] } })
  })
  await page.route("**/api/shipping/quote", (route: Route) => {
    const body = JSON.parse(route.request().postData() || "{}")
    quoteBodies.push(body)
    return route.fulfill({ json: quote(body) })
  })
  return quoteBodies
}

const naira = (text: string) => Number(text.replace(/[^0-9]/g, ""))

async function fillContact(page: Page) {
  await page.getByLabel("First name").fill("Ada")
  await page.getByLabel("Last name").fill("Test")
  await page.getByLabel("Email").first().fill("ada@example.test")
  await page.getByLabel(/^Address/).fill("1 Test Street")
}

async function selectDestination(page: Page, state: string, city: string) {
  await page.getByLabel("Country").selectOption({ label: "Nigeria" })
  await page.getByLabel(/State/).selectOption({ label: state })
  await page.getByLabel(/City/).selectOption({ label: city })
}

async function selectIbadan(page: Page, lga: string, area: string) {
  await page.getByLabel("Country").selectOption({ label: "Nigeria" })
  await page.getByLabel(/State/).selectOption({ label: "Oyo" })
  await page.getByLabel("Local government area").selectOption({ label: lga })
  await page.getByRole("combobox", { name: "Area", exact: true }).selectOption({ label: area })
}

async function startCheckout(page: Page, quote?: QuoteMock) {
  const bodies = await mockGeoAndQuote(page, quote)
  await forbidOrders(page)
  await addPdpItemToCart(page)
  await page.goto("/checkout")
  await fillContact(page)
  return bodies
}

const totalsRegion = (page: Page) => page.getByRole("region", { name: "Order total" })
function value(page: Page, label: string) {
  return totalsRegion(page)
    .locator("div")
    .filter({ has: page.locator(":scope > span", { hasText: new RegExp(`^${label}`) }) })
    .last()
    .locator(":scope > span")
    .nth(1)
}

async function gotoReview(page: Page) {
  await page.getByRole("button", { name: "Continue to payment" }).click()
  await page.getByRole("button", { name: "Review order" }).click()
  await expect(page.getByRole("heading", { level: 2, name: "Review your order" })).toBeVisible()
}

test.describe("delivery wording and checkout", () => {
  // /faq is checked separately: the client's FAQ says free delivery is for sales and events only.
  for (const path of ["/", "/shop", PDP_PATH, "/shipping", "/terms", "/offers", "/deals", "/login", "/register"]) {
    test(`${path}: no free-delivery, speed-tier or delivery-time claims`, async ({ page }) => {
      await page.goto(path)
      await expect(page.locator("main")).toBeVisible()
      // The sale announcement (client, Dec 2026) is the one place allowed to mention free
      // delivery, with the sale's thresholds; everything else on the page is checked as before.
      const bar = page.getByRole("region", { name: /Announcements/ })
      // innerText skips display:none, so hide the bar for the read and put it back.
      const text = await page.locator("body").evaluate(body => {
        const bars = [...body.querySelectorAll<HTMLElement>(".announce")]
        bars.forEach(el => (el.style.display = "none"))
        const t = (body as HTMLElement).innerText
        bars.forEach(el => (el.style.display = ""))
        return t
      })
      expect(text).not.toMatch(FORBIDDEN)
      for (const item of await bar.getByRole("listitem").allInnerTexts()) {
        if (FORBIDDEN.test(item)) expect(item.toLowerCase()).toBe(SALE_ANNOUNCEMENT.toLowerCase())
      }
    })
  }

  test("cart sheet carries the zone-neutral delivery wording", async ({ page }) => {
    await addPdpItemToCart(page)
    // The bar may promise free delivery only in the sale announcement, with the sale's thresholds.
    const announcements = await page.getByRole("list", { name: "Store announcements" }).getByRole("listitem").allInnerTexts()
    for (const text of announcements) {
      if (FORBIDDEN.test(text)) expect(text.toLowerCase()).toBe(SALE_ANNOUNCEMENT.toLowerCase())
    }
    await page.getByRole("button", { name: "Cart, 1 item" }).click()
    await expect(page.getByRole("dialog", { name: /Your cart/ }).getByText(NOTE)).toBeVisible()
  })

  test("FAQs: questions and answers, with the delivery fees and times", async ({ page }) => {
    await page.goto("/faq")
    const main = page.getByRole("main")
    await expect(page.getByRole("heading", { level: 1, name: "Frequently Asked Questions" })).toBeVisible()
    for (const group of ["Ordering and payment", "Delivery", "Products and authenticity", "Returns and refunds", "Wholesale and account"]) {
      await expect(main.getByRole("heading", { level: 2, name: group })).toBeVisible()
    }
    await expect(main.getByRole("heading", { level: 3, name: "How much does delivery cost, and how long does it take?" })).toBeVisible()
    // Fees come from the delivery settings (code defaults in mock mode).
    await expect(main).toContainText("Standard delivery (Ibadan only): ₦1,500. Takes 2 to 5 working days.")
    // Bracketed spots match checkout: express ETA, and the payment methods checkout lists.
    await expect(main).toContainText("Express delivery (Ibadan only): ₦3,500. Same or next working day.")
    await expect(main).not.toContainText("12 noon")
    await expect(main).toContainText(
      "debit or credit card (Visa, Mastercard, Verve), bank transfer, USSD and mobile money (MTN, Airtel, Glo)",
    )
    await expect(main).toContainText("Delivery takes 2 to 5 working days.")
    await expect(main).toContainText("within 7 days of delivery")
    // Free delivery is only claimed as a sale/event offer.
    await expect(main).toContainText("Free delivery is available only during our sales and special events.")
    await expect(main).not.toContainText("[")
  })

  test("Ibadan during the sale: flat fee added to the total", async ({ page }) => {
    test.slow()
    const bodies = await startCheckout(page)
    await selectIbadan(page, "Ibadan North", "Bodija")
    // Client (Dec 2026): the free-delivery threshold for the address, not the rider line.
    await expect(page.getByText("Free delivery on orders above ₦50,000.")).toBeVisible()
    await expect(page.getByText(/delivered to your address by our rider/i)).toHaveCount(0)
    await gotoReview(page)

    expect(bodies.at(-1)).toMatchObject({ state: "Oyo", lga: "Ibadan North" })
    const subtotal = naira(await value(page, "Subtotal").innerText())
    const delivery = naira(await value(page, "Delivery").innerText())
    const total = naira(await value(page, "Total").innerText())
    expect(delivery).toBe(3000)
    expect(total).toBe(subtotal + 3000)
    // No VAT (client, Dec 2026).
    await expect(page.getByText(/VAT/)).toHaveCount(0)
    await expect(page.getByRole("main")).toContainText("Bodija, Ibadan North")
  })

  test("Ibadan over the threshold: Delivery shows Free", async ({ page }) => {
    test.slow()
    await startCheckout(page, () => ({
      ...IBADAN_SALE,
      free: true,
      options: [{ ...IBADAN_SALE.options[0], feeNgn: 0 }],
    }))
    await selectIbadan(page, "Akinyele", "Other area in this LGA")
    await expect(page.getByText(/qualifies for free delivery/i)).toBeVisible()
    await gotoReview(page)

    await expect(value(page, "Delivery")).toHaveText("Free")
    const subtotal = naira(await value(page, "Subtotal").innerText())
    const total = naira(await value(page, "Total").innerText())
    expect(total).toBe(subtotal)
  })

  test("Ibadan after the sale: choose Standard or Express", async ({ page }) => {
    test.slow()
    await startCheckout(page, () => ({
      zone: "ibadan",
      saleActive: false,
      free: false,
      options: [
        { id: "ibadan:standard", label: "Standard", eta: "2 to 5 working days", feeNgn: 1500 },
        { id: "ibadan:express", label: "Express", eta: "Same or next working day", feeNgn: 3500 },
      ],
    }))
    await selectIbadan(page, "Ibadan North", "Agodi")
    await expect(page.getByText("2 to 5 working days")).toBeVisible()
    await page.getByRole("radio", { name: /Express/ }).check()
    await gotoReview(page)

    expect(naira(await value(page, "Delivery").innerText())).toBe(3500)
  })

  test("Elsewhere in Oyo State: arranged after the order, no fee", async ({ page }) => {
    test.slow()
    const bodies = await startCheckout(page)
    await page.getByLabel("Country").selectOption({ label: "Nigeria" })
    await page.getByLabel(/State/).selectOption({ label: "Oyo" })
    await page.getByLabel("Local government area").selectOption({ label: "Elsewhere in Oyo State" })
    await page.getByLabel(/City/).selectOption({ label: "Ogbomoso" })
    await expect(page.getByText(/arrange delivery and share the fee/i)).toBeVisible()
    await expect(page.getByText(/Free delivery on orders above ₦100,000\./)).toBeVisible()
    expect(bodies.at(-1)).toMatchObject({ state: "Oyo", lga: "" })
    await gotoReview(page)

    await expect(value(page, "Delivery")).toHaveText("Arranged after order")
    const subtotal = naira(await value(page, "Subtotal").innerText())
    expect(naira(await value(page, "Total").innerText())).toBe(subtotal)
  })

  test("GIG can't price the address: arranged after the order; free when the sale applies", async ({ page }) => {
    test.slow()
    await startCheckout(page, () => ({ zone: "manual", free: true }))
    await selectDestination(page, "Lagos", "Ikeja")
    await expect(page.getByText(/qualifies for free delivery.*contact you after your order/i)).toBeVisible()
    await gotoReview(page)
    await expect(value(page, "Delivery")).toHaveText("Free")
  })

  test("Outside Oyo: GIG terminal pickup adds a fee", async ({ page }) => {
    test.slow()
    await startCheckout(page)
    await selectDestination(page, "Lagos", "Ikeja")
    await expect(page.getByText(/Ikeja Terminal/)).toBeVisible()
    await expect(page.getByText(/Free delivery on orders above ₦100,000\./)).toBeVisible()
    await gotoReview(page)

    const subtotal = naira(await value(page, "Subtotal").innerText())
    const delivery = naira(await value(page, "Delivery").innerText())
    const total = naira(await value(page, "Total").innerText())
    expect(delivery).toBe(3500)
    expect(total).toBe(subtotal + 3500)
    await expect(page.getByRole("main").getByText(/Ikeja Terminal/)).toBeVisible()
  })

  test("Other states: choose GIG home delivery or terminal pickup", async ({ page }) => {
    test.slow()
    const bodies = await startCheckout(page, () => ({
      ...GIG_LAGOS,
      home: { id: "gig:home", label: "GIG Home Delivery", eta: "2 to 5 working days", feeNgn: 5200 },
    }))
    await selectDestination(page, "Lagos", "Ikeja")
    const home = page.getByRole("radio", { name: /GIG Home Delivery/ })
    await expect(home).toBeChecked() // listed first
    expect(bodies.at(-1)).toMatchObject({ state: "Lagos", city: "Ikeja" })
    await page.getByRole("radio", { name: /Ikeja Terminal/ }).check()
    await gotoReview(page)
    expect(naira(await value(page, "Delivery").innerText())).toBe(3500)

    await page.getByRole("button", { name: "Edit" }).first().click()
    await page.getByRole("radio", { name: /GIG Home Delivery/ }).check()
    await gotoReview(page)
    expect(naira(await value(page, "Delivery").innerText())).toBe(5200)
  })

  test("Other states: pick a terminal from the list; another town starts from its own first terminal", async ({ page }) => {
    test.slow()
    const terminal = (id: number, name: string, priceNgn = 3500) => ({
      ...GIG_LAGOS.options[0],
      id: `gig:4:${id}`,
      serviceCentreId: id,
      serviceCentreName: name,
      address: `${name} Road, Lagos`,
      priceNgn,
    })
    const ikeja = terminal(17, "IKEJA")
    const yaba = terminal(29, "YABA")
    const epe = terminal(385, "EPE", 4100)
    await startCheckout(page, body => ({
      ...GIG_LAGOS,
      options: body.city === "Ikeja" ? [ikeja, yaba, epe] : [epe, yaba, ikeja],
      home: { id: "gig:home", label: "GIG Home Delivery", eta: "2 to 5 working days", feeNgn: 5200 },
    }))
    await selectDestination(page, "Lagos", "Ikeja")
    const list = page.getByLabel("Pickup terminal")
    await expect(page.getByRole("radio", { name: /GIG Home Delivery/ })).toBeChecked()
    await expect(list).toHaveCount(0)

    await page.getByRole("radio", { name: /GIG Terminal Pickup/ }).check()
    await expect(list).toHaveValue("gig:4:17")
    await expect(list.locator("option")).toHaveText(["IKEJA", "YABA", "EPE (₦4,100)"])
    await list.selectOption("gig:4:29")
    await expect(page.getByText(/YABA Road, Lagos/)).toBeVisible()
    await gotoReview(page)
    expect(naira(await value(page, "Delivery").innerText())).toBe(3500)
    await expect(page.getByRole("main").getByText(/GIG Terminal Pickup — YABA/)).toBeVisible()

    await page.getByRole("button", { name: "Edit" }).first().click()
    await page.getByLabel(/City/).selectOption({ label: "Other (not listed)" })
    await expect(list).toHaveValue("gig:4:385")
  })

  test("GIG unavailable: the fallback price is offered", async ({ page }) => {
    test.slow()
    await startCheckout(page, () => ({
      zone: "gig",
      saleActive: true,
      free: false,
      options: [],
      fallback: { id: "gig:fallback", label: "GIG delivery", eta: "2 to 5 working days", feeNgn: 4500 },
    }))
    await selectDestination(page, "Lagos", "Ikeja")
    await expect(page.getByText(/confirm your nearest GIG terminal/i)).toBeVisible()
    await gotoReview(page)
    expect(naira(await value(page, "Delivery").innerText())).toBe(4500)
  })
})
