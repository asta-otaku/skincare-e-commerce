import { test, expect, addPdpItemToCart, PDP_PATH } from "./fixtures"
import type { Page, Route } from "@playwright/test"

/**
 * Two delivery zones:
 * - Outside Oyo: GIG Logistics terminal pickup, priced live and paid at checkout.
 * - Oyo / Ibadan: arranged manually after the order (no fee at checkout).
 * One source for the wording: lib/storefront-copy.ts.
 *
 * The GIG endpoints are mocked at the network layer so these tests are deterministic
 * whether or not GIG credentials are configured in the environment.
 */
const NOTE = /Delivery options are shown at checkout/
// Still banned anywhere: free delivery, a named speed tier, a delivery-time promise.
const FORBIDDEN = /free (standard )?(delivery|shipping)|express (delivery|shipping)|business days/i

async function forbidOrders(page: Page) {
  await page.route("**/api/orders**", (route: Route) => route.abort())
}

/** Mock the GIG-backed shipping endpoints. */
async function mockShipping(page: Page) {
  await page.route("**/api/shipping/states", (route: Route) =>
    route.fulfill({
      json: { states: [{ stateId: 30, stateName: "Oyo" }, { stateId: 4, stateName: "Lagos" }] },
    }),
  )
  await page.route("**/api/shipping/quote", (route: Route) => {
    const body = JSON.parse(route.request().postData() || "{}")
    if (body.stateId === 30) return route.fulfill({ json: { zone: "oyo", options: [] } })
    return route.fulfill({
      json: {
        zone: "gig",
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
      },
    })
  })
}

const naira = (text: string) => Number(text.replace(/[^0-9]/g, ""))

async function fillContact(page: Page) {
  await page.getByLabel("First name").fill("Ada")
  await page.getByLabel("Last name").fill("Test")
  await page.getByLabel("Email").first().fill("ada@example.test")
  await page.getByLabel(/^Address/).fill("1 Test Street")
  await page.getByLabel("City").fill("Lagos")
}

test.describe("delivery wording and checkout", () => {
  for (const path of ["/", "/shop", PDP_PATH, "/shipping", "/faq", "/terms", "/offers", "/deals", "/login", "/register"]) {
    test(`${path}: no free-delivery, speed-tier or delivery-time claims`, async ({ page }) => {
      await page.goto(path)
      await expect(page.locator("main")).toBeVisible()
      expect(await page.locator("body").innerText()).not.toMatch(FORBIDDEN)
    })
  }

  test("cart sheet carries the zone-neutral delivery wording", async ({ page }) => {
    await addPdpItemToCart(page)
    expect(await page.getByRole("list", { name: "Store announcements" }).innerText()).not.toMatch(FORBIDDEN)
    await page.getByRole("button", { name: "Cart, 1 item" }).click()
    const sheet = page.getByRole("dialog", { name: /Your cart/ })
    await expect(sheet.getByText(NOTE)).toBeVisible()
  })

  test("Oyo: manual delivery, no fee, total = products + VAT", async ({ page }) => {
    test.slow()
    await mockShipping(page)
    await forbidOrders(page)
    await addPdpItemToCart(page)
    await page.goto("/checkout")
    await expect(page.getByRole("heading", { level: 2, name: "Shipping" })).toBeVisible()
    await expect(page.getByRole("radio", { name: /express|standard/i })).toHaveCount(0)

    await fillContact(page)
    await page.getByLabel("State").selectOption({ label: "Oyo" })
    await expect(page.getByRole("main").getByText(NOTE).first()).toBeVisible()

    await page.getByRole("button", { name: "Continue to payment" }).click()
    await page.getByRole("button", { name: "Review order" }).click()
    await expect(page.getByRole("heading", { level: 2, name: "Review your order" })).toBeVisible()

    const totals = page.getByRole("region", { name: "Order total" })
    await expect(totals).toContainText("Delivery")
    await expect(totals).toContainText("Arranged after order")
    const value = (label: string) =>
      totals.locator("div").filter({ has: page.locator(":scope > span", { hasText: new RegExp(`^${label}`) }) }).last().locator(":scope > span").nth(1)
    const subtotal = naira(await value("Subtotal").innerText())
    const vat = naira(await value("VAT").innerText())
    const total = naira(await value("Total").innerText())
    expect(vat).toBe(Math.round(subtotal * 0.075))
    expect(total).toBe(subtotal + vat)
  })

  test("Outside Oyo: GIG terminal pickup adds a fee to the total", async ({ page }) => {
    test.slow()
    await mockShipping(page)
    await forbidOrders(page)
    await addPdpItemToCart(page)
    await page.goto("/checkout")
    await expect(page.getByRole("heading", { level: 2, name: "Shipping" })).toBeVisible()

    await fillContact(page)
    await page.getByLabel("State").selectOption({ label: "Lagos" })

    // The GIG terminal option appears and auto-selects; its fee shows.
    const terminal = page.getByText(/Ikeja Terminal/)
    await expect(terminal).toBeVisible()

    await page.getByRole("button", { name: "Continue to payment" }).click()
    await page.getByRole("button", { name: "Review order" }).click()
    await expect(page.getByRole("heading", { level: 2, name: "Review your order" })).toBeVisible()

    const totals = page.getByRole("region", { name: "Order total" })
    const value = (label: string) =>
      totals.locator("div").filter({ has: page.locator(":scope > span", { hasText: new RegExp(`^${label}`) }) }).last().locator(":scope > span").nth(1)
    const subtotal = naira(await value("Subtotal").innerText())
    const delivery = naira(await value("Delivery").innerText())
    const vat = naira(await value("VAT").innerText())
    const total = naira(await value("Total").innerText())
    expect(delivery).toBe(3500)
    expect(total).toBe(subtotal + delivery + vat)
    // The chosen terminal is shown on review instead of the manual note.
    await expect(page.getByRole("main").getByText(/Ikeja Terminal/)).toBeVisible()
  })
})
