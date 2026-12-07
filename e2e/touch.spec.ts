import { test, expect, expectHeroSlide, waitForHydration } from "./fixtures"

// Runs in the "touch" project: iPhone 13 viewport, hasTouch + isMobile, Chromium. Every
// interaction is a real tap(), which waits for the page to acknowledge the touch event: a busy
// main thread or a swallowed pointerdown fails here even when click() would pass.
test.describe("touch: header controls", () => {
  for (const path of ["/", "/shop"]) {
    test(`${path}: menu, search and cart open on tap`, async ({ page }) => {
      await page.goto(path)
      const header = page.getByRole("banner")
      await waitForHydration(header.getByRole("button", { name: "Open menu" }))

      await header.getByRole("button", { name: "Open menu" }).tap()
      const menu = page.getByRole("dialog", { name: "Menu" })
      await expect(menu).toBeVisible()
      await expect(menu.getByRole("navigation", { name: "Mobile" })).toBeVisible()
      await menu.getByRole("button", { name: "Close" }).tap()
      await expect(menu).toBeHidden()

      await header.getByRole("button", { name: "Search", exact: true }).tap()
      const search = page.getByRole("dialog", { name: "Search products" })
      await expect(search).toBeVisible()
      await search.getByRole("button", { name: "Close" }).tap()
      await expect(search).toBeHidden()

      await header.getByRole("button", { name: /^Cart, \d+ items?$/ }).tap()
      const cart = page.getByRole("dialog", { name: /Your cart/ })
      await expect(cart).toBeVisible()
      await cart.getByRole("button", { name: "Close" }).tap()
      await expect(cart).toBeHidden()
    })
  }
})

test.describe("touch: side menu links", () => {
  test("the side menu lists Shop Wholesale after Shop by ingredient, and it opens the wholesale page", async ({ page }) => {
    await page.goto("/")
    const header = page.getByRole("banner")
    await waitForHydration(header.getByRole("button", { name: "Open menu" }))
    await header.getByRole("button", { name: "Open menu" }).tap()
    const nav = page.getByRole("dialog", { name: "Menu" }).getByRole("navigation", { name: "Mobile" })
    const wholesale = nav.getByRole("link", { name: "Shop Wholesale" })
    await expect(wholesale).toBeVisible()
    await expect(wholesale).toHaveAttribute("href", "/wholesale")
    await expect(nav.getByRole("link", { name: "Shop Wholesale" })).toHaveCount(1)
    // Client (Dec 2026): right after "Shop by ingredient".
    const order = await nav.evaluate(el =>
      [...el.querySelectorAll(":scope > div > details > summary, :scope > div > a")].map(n => n.textContent?.trim() ?? ""),
    )
    const ingredient = order.findIndex(t => /^Shop by ingredient/i.test(t))
    expect(ingredient).toBeGreaterThan(-1)
    expect(order[ingredient + 1]).toBe("Shop Wholesale")
    await wholesale.tap()
    await expect(page).toHaveURL(/\/wholesale$/)
    await expect(page.getByRole("heading", { level: 1, name: "Wholesale Store" })).toBeVisible()
  })
})

test.describe("touch: layout", () => {
  for (const path of ["/", "/shop"]) {
    test(`${path}: nothing widens the page past the phone screen`, async ({ page }) => {
      await page.goto(path)
      await page.waitForLoadState("load")
      // A phone lays the page out wider (and zooms out) if anything overflows sideways. The home
      // ritual row once did, through absolutely positioned sr-only text in off-screen cards.
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }))
      expect(innerWidth).toBe(390)
      expect(scrollWidth).toBeLessThanOrEqual(390)
    })
  }
})

test.describe("touch: product cards and hero", () => {
  test("quick-add on a card adds to the bag", async ({ page }) => {
    await page.goto("/shop")
    const add = page.getByRole("button", { name: /^Add .+ to cart$/ }).first()
    await waitForHydration(add)
    await add.tap()
    await expect(page.getByRole("button", { name: "Cart, 1 item" })).toBeVisible()
    await expect(page.locator("#site-announcer")).toHaveText(/Added .+ to cart/)
  })

  test("hero arrows respond to taps (no pause button or dots, by request)", async ({ page }) => {
    await page.goto("/")
    const hero = page.getByRole("region", { name: "Featured campaigns" })
    await waitForHydration(hero.getByRole("button", { name: "Next slide" }))
    await expect(hero.getByRole("button", { name: /pause|play/i })).toHaveCount(0)
    await hero.getByRole("button", { name: "Next slide" }).tap()
    await expectHeroSlide(hero, 2)
    await hero.getByRole("button", { name: "Next slide" }).tap()
    await expectHeroSlide(hero, 3)
    await hero.getByRole("button", { name: "Previous slide" }).tap()
    await expectHeroSlide(hero, 2)
  })
})

test.describe("touch: hero autoplay", () => {
  test("advances by itself, and keeps going after a tap on a control", async ({ page }) => {
    test.slow() // two autoplay intervals
    await page.goto("/")
    const hero = page.getByRole("region", { name: "Featured campaigns" })
    await waitForHydration(hero.getByRole("button", { name: "Next slide" }))
    await expectHeroSlide(hero, 2, { timeout: 10_000 })
    // A tap leaves focus on the button (no keyboard focus ring): autoplay must not stay held.
    await hero.getByRole("button", { name: "Next slide" }).tap()
    await expectHeroSlide(hero, 3)
    await expectHeroSlide(hero, 1, { timeout: 10_000 })
  })
})
