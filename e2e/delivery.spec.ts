import { test, expect, addPdpItemToCart, PDP_PATH } from "./fixtures"
import type { Page, Route } from "@playwright/test"

/**
 * Three delivery zones (lib/delivery/zones.ts):
 *   - Outside Oyo        -> GIG terminal pickup (live quote, fee at checkout)
 *   - Oyo + Ibadan metro -> flat Ibadan fee at checkout
 *   - Oyo, not Ibadan    -> manual follow-up, no fee at checkout
 * Geo + quote endpoints are mocked so these are deterministic regardless of config.
 */
const NOTE = /Delivery options are shown at checkout/
const FORBIDDEN = /free (standard )?(delivery|shipping)|express (delivery|shipping)|business days/i

async function forbidOrders(page: Page) {
  await page.route("**/api/orders**", (route: Route) => route.abort())
}

async function mockGeoAndQuote(page: Page) {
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
    const cities =
      state === "OY" ? ["Ibadan", "Ogbomoso", "Other (not listed)"] : ["Ikeja", "Other (not listed)"]
    return route.fulfill({ json: { cities } })
  })
  await page.route("**/api/shipping/quote", (route: Route) => {
    const body = JSON.parse(route.request().postData() || "{}")
    if (/oyo/i.test(body.state) && /ibadan/i.test(body.city)) {
      return route.fulfill({ json: { zone: "ibadan_flat", feeNgn: 3000 } })
    }
    if (/oyo/i.test(body.state)) return route.fulfill({ json: { zone: "oyo_manual" } })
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
}

async function selectDestination(page: Page, state: string, city: string) {
  await page.getByLabel("Country").selectOption({ label: "Nigeria" })
  await page.getByLabel(/State/).selectOption({ label: state })
  await page.getByLabel(/City/).selectOption({ label: city })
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
    await expect(page.getByRole("dialog", { name: /Your cart/ }).getByText(NOTE)).toBeVisible()
  })

  test("Oyo + Ibadan: flat fee added to the total", async ({ page }) => {
    test.slow()
    await mockGeoAndQuote(page)
    await forbidOrders(page)
    await addPdpItemToCart(page)
    await page.goto("/checkout")
    await fillContact(page)
    await selectDestination(page, "Oyo", "Ibadan")
    await expect(page.getByText(/Home delivery within Ibadan/)).toBeVisible()
    await gotoReview(page)

    const subtotal = naira(await value(page, "Subtotal").innerText())
    const delivery = naira(await value(page, "Delivery").innerText())
    const vat = naira(await value(page, "VAT").innerText())
    const total = naira(await value(page, "Total").innerText())
    expect(delivery).toBe(3000)
    expect(total).toBe(subtotal + 3000 + vat)
  })

  test("Oyo, not Ibadan: manual follow-up, no fee", async ({ page }) => {
    test.slow()
    await mockGeoAndQuote(page)
    await forbidOrders(page)
    await addPdpItemToCart(page)
    await page.goto("/checkout")
    await fillContact(page)
    await selectDestination(page, "Oyo", "Ogbomoso")
    await expect(page.getByText(/contact you after your order/i)).toBeVisible()
    await gotoReview(page)

    const totals = totalsRegion(page)
    await expect(totals).toContainText("Arranged after order")
    const subtotal = naira(await value(page, "Subtotal").innerText())
    const vat = naira(await value(page, "VAT").innerText())
    const total = naira(await value(page, "Total").innerText())
    expect(total).toBe(subtotal + vat)
  })

  test("Outside Oyo: GIG terminal pickup adds a fee", async ({ page }) => {
    test.slow()
    await mockGeoAndQuote(page)
    await forbidOrders(page)
    await addPdpItemToCart(page)
    await page.goto("/checkout")
    await fillContact(page)
    await selectDestination(page, "Lagos", "Ikeja")
    await expect(page.getByText(/Ikeja Terminal/)).toBeVisible()
    await gotoReview(page)

    const subtotal = naira(await value(page, "Subtotal").innerText())
    const delivery = naira(await value(page, "Delivery").innerText())
    const vat = naira(await value(page, "VAT").innerText())
    const total = naira(await value(page, "Total").innerText())
    expect(delivery).toBe(3500)
    expect(total).toBe(subtotal + 3500 + vat)
    await expect(page.getByRole("main").getByText(/Ikeja Terminal/)).toBeVisible()
  })
})
