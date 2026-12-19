import { test, expect } from "./fixtures"
import type { Route } from "@playwright/test"
import { UNSUBSCRIBE_PAGE } from "../lib/newsletter/words"

/**
 * /unsubscribe, in mock mode (Supabase is blanked), so the POST is answered by page.route.
 * Synthetic token; nothing real is unsubscribed.
 */
const TOKEN = "cd".repeat(32)
const API = "**/api/newsletter/unsubscribe**"

test.describe("unsubscribe page", () => {
  test("shows the confirm button and changes nothing until it is pressed", async ({ page }) => {
    const calls: string[] = []
    await page.route(API, (route: Route) => {
      calls.push(route.request().url())
      return route.fulfill({ status: 200, json: { ok: true } })
    })
    await page.goto(`/unsubscribe?t=${TOKEN}`)
    await expect(page.getByRole("heading", { level: 1, name: UNSUBSCRIBE_PAGE.title })).toBeVisible()
    await expect(page.getByRole("button", { name: UNSUBSCRIBE_PAGE.button })).toBeVisible()
    expect(calls).toEqual([])
  })

  test("a 200 answer shows the success words", async ({ page }) => {
    await page.route(API, (route: Route) => route.fulfill({ status: 200, json: { ok: true } }))
    await page.goto(`/unsubscribe?t=${TOKEN}`)
    await page.getByRole("button", { name: UNSUBSCRIBE_PAGE.button }).click()
    await expect(page.getByText(UNSUBSCRIBE_PAGE.done)).toBeVisible()
  })

  test("a 404 answer shows the bad-link words", async ({ page }) => {
    await page.route(API, (route: Route) => route.fulfill({ status: 404, json: { error: "Invalid link." } }))
    await page.goto(`/unsubscribe?t=${TOKEN}`)
    await page.getByRole("button", { name: UNSUBSCRIBE_PAGE.button }).click()
    const { before, link, after } = UNSUBSCRIBE_PAGE.bad
    await expect(page.getByText(`${before}${link}${after}`)).toBeVisible()
    await expect(page.getByRole("link", { name: link })).toHaveAttribute("href", "/contact")
  })

  test("a missing token shows the bad-link words and no button", async ({ page }) => {
    await page.goto("/unsubscribe")
    await expect(page.getByRole("link", { name: UNSUBSCRIBE_PAGE.bad.link })).toBeVisible()
    await expect(page.getByRole("button", { name: UNSUBSCRIBE_PAGE.button })).toHaveCount(0)
  })

  test("GET on the API (a mail app that opens the link) redirects to the page and unsubscribes nobody", async ({ request }) => {
    // Not stubbed: the real route in mock mode, where there is no database to change.
    const res = await request.get(`/api/newsletter/unsubscribe?t=${TOKEN}`, { maxRedirects: 0 })
    expect(res.status()).toBe(303)
    expect(new URL(res.headers().location).pathname + new URL(res.headers().location).search).toBe(`/unsubscribe?t=${TOKEN}`)
  })
})
