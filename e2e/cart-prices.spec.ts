import { test, expect, addPdpItemToCart, PDP_NAME } from "./fixtures"
import type { Page } from "@playwright/test"

/**
 * A cart line keeps the price from when it was added. These tests rewrite the stored line to an
 * older price, as if the admin changed the price afterwards; the mock catalogue holds the
 * current one (Hydrating Facial Cleanser: 237ml ₦5,500, 473ml ₦9,200, 1L ₦16,500).
 */
const KEY = "hayda-cart-guest-v1"

async function ageStoredLine(page: Page, patch: Record<string, unknown>) {
  await page.evaluate(
    ([key, p]) => {
      const items = JSON.parse(localStorage.getItem(key) || "[]") as Record<string, unknown>[]
      if (!items.length) throw new Error("guest cart is empty")
      localStorage.setItem(key, JSON.stringify([{ ...items[0], ...p }]))
    },
    [KEY, patch] as const,
  )
}

async function storedLine(page: Page) {
  return page.evaluate(key => (JSON.parse(localStorage.getItem(key) || "[]") as Record<string, unknown>[])[0], KEY)
}

async function openCart(page: Page) {
  await page.reload()
  const cartButton = page.getByRole("button", { name: "Cart, 1 item" })
  await expect(cartButton).toBeVisible()
  await cartButton.click()
  const sheet = page.getByRole("dialog", { name: /Your cart/ })
  await expect(sheet).toBeVisible()
  return sheet
}

test.describe("cart prices follow the catalogue", () => {
  test("a raised price replaces the stored one and the shopper is told", async ({ page }) => {
    await addPdpItemToCart(page)
    // An older cart line: no size label, sizes saved at the old prices.
    await ageStoredLine(page, {
      price: 4000,
      listPrice: 4000,
      skuPrice: 4000,
      variantLabel: undefined,
      variants: [
        { label: "237ml", price: 4000 },
        { label: "473ml", price: 9200 },
      ],
    })

    const sheet = await openCart(page)
    const notice = sheet.getByTestId("cart-price-notice")
    await expect(notice).toContainText("A price has changed since you added this item.")
    await expect(notice).toContainText(PDP_NAME)
    await expect(notice).toContainText("₦4,000")
    await expect(notice).toContainText("₦5,500")
    await expect(sheet.getByText("Subtotal").locator("..")).toContainText("₦5,500")

    // The stored line is updated too, so the next visit starts from the current price.
    await expect.poll(async () => (await storedLine(page))?.skuPrice).toBe(5500)
    expect((await storedLine(page))?.variantLabel).toBe("237ml")

    await notice.getByRole("button", { name: "Got it" }).click()
    await expect(sheet.getByTestId("cart-price-notice")).toHaveCount(0)
  })

  test("a chosen size keeps its own new price, not the base price", async ({ page }) => {
    await addPdpItemToCart(page)
    await ageStoredLine(page, {
      name: `${PDP_NAME} (473ml)`,
      price: 5500,
      listPrice: 5500,
      skuPrice: 8000,
      variantLabel: "473ml",
    })

    const sheet = await openCart(page)
    const notice = sheet.getByTestId("cart-price-notice")
    await expect(notice).toContainText("₦8,000")
    await expect(notice).toContainText("₦9,200")
    await expect(sheet.getByText("Subtotal").locator("..")).toContainText("₦9,200")
  })

  test("checkout shows the change in the order summary", async ({ page }) => {
    await page.route("**/api/orders**", route => route.abort())
    await addPdpItemToCart(page)
    await ageStoredLine(page, { price: 6000, listPrice: 6000, skuPrice: 6000, variantLabel: "237ml" })

    await page.goto("/checkout")
    const summary = page.getByRole("complementary", { name: "Order summary" })
    const notice = summary.getByTestId("cart-price-notice")
    await expect(notice).toContainText("₦6,000")
    await expect(notice).toContainText("₦5,500")
  })

  test("an unchanged price shows no notice", async ({ page }) => {
    await addPdpItemToCart(page)
    const sheet = await openCart(page)
    await expect(sheet.getByText("Subtotal").locator("..")).toContainText("₦5,500")
    await expect(sheet.getByTestId("cart-price-notice")).toHaveCount(0)
  })
})
