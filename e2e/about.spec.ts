import { test, expect } from "./fixtures"

test("Our Story shows the client's copy and both calls to action", async ({ page }) => {
  await page.goto("/about")
  await expect(page.getByRole("heading", { level: 1, name: "Your hub for all your skin needs" })).toBeVisible()
  const main = page.getByRole("main")
  for (const name of [
    "Skincare that is safe, simple and affordable",
    "Our mission",
    "Our vision",
    "What we offer",
    "Our promise",
    "Not sure where to start?",
  ]) {
    await expect(main.getByRole("heading", { level: 2, name, exact: true })).toBeVisible()
  }
  for (const name of [
    "Dermatologist-tested products",
    "Our own natural body oils",
    "Personal consultations",
    "Skincare guides and tools",
    "Authentic products",
    "Dermatologist-tested brands",
    "Honest advice",
    "Delivery across Nigeria",
  ]) {
    await expect(main.getByRole("heading", { level: 3, name, exact: true })).toBeVisible()
  }
  await expect(main.getByText(/We bridge the gap between overpriced luxury skincare and unsafe, cheap alternatives/)).toBeVisible()
  const chat = main.getByRole("link", { name: "Chat on WhatsApp" })
  await expect(chat).toHaveAttribute("href", /^https:\/\/wa\.me\/\d+$/)
  await expect(chat).toHaveAttribute("rel", "noopener noreferrer")
  await expect(main.getByRole("link", { name: "Shop Now" })).toHaveAttribute("href", "/shop")
  // The old Lagos-based story is gone.
  await expect(main.getByText(/Lagos/)).toHaveCount(0)
})
