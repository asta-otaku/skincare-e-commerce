import { test, expect, type Page, type Route } from "@playwright/test"
import { PRIVATE_CODE_MESSAGES as M } from "../../lib/private-codes"

/**
 * The owner's Codes page in local mock mode (mock `next dev`; the admin session lives in
 * localStorage). Mock mode has no database or server session, so the routes are stubbed here;
 * the real refusals (owner only, one person, one use) and the database's answers are checked by
 * hand on staging.
 */
async function signInAs(page: Page, role: "admin" | "sub_admin") {
  await page.addInitScript(r => {
    localStorage.setItem("hayda_admin", JSON.stringify({ email: "e2e@example.test", name: "E2E", role: r, signedInAt: Date.now() }))
  }, role)
}

const row = (over: Record<string, unknown>) => ({
  code: "HS-AAAAAAAA",
  assigned_email: "ada@example.test",
  label: "Ada",
  discount_pct: 10,
  discount_ngn: null,
  allow_collect: true,
  claimed_order_reference: null,
  expires_at: null,
  created_at: "2026-12-01T10:00:00.000Z",
  status: "ok",
  ...over,
})

test.describe("admin codes (mock mode)", () => {
  test("without a database the page says so instead of failing", async ({ page }) => {
    await signInAs(page, "admin")
    // The dev server compiles the route on first use, so wait for its real answer.
    const answer = page.waitForResponse(r => r.url().endsWith("/api/admin/codes"), { timeout: 60_000 })
    await page.goto("/admin/codes")
    await expect(page.getByRole("heading", { level: 1, name: M.pageTitle })).toBeVisible({ timeout: 60_000 })
    expect((await answer).status()).toBe(503)
    await expect(page.getByRole("status").filter({ hasText: M.unavailable })).toBeVisible()
    await expect(page.getByRole("button", { name: M.makeCode })).toHaveCount(0)
  })

  test("the owner makes a code with a percentage or a naira discount, and the list shows every state", async ({ page }) => {
    await signInAs(page, "admin")
    const rows = [
      row({ code: "HS-UNUSED22", label: "Unused one", status: "ok" }),
      row({ code: "HS-ONORDER2", label: "On order one", status: "claimed", claimed_order_reference: "HAY-TEST-1" }),
      row({ code: "HS-USEDONE2", label: "Used one", status: "used", claimed_order_reference: "HAY-TEST-2" }),
      row({ code: "HS-OFFONE22", label: "Off one", status: "off", allow_collect: false }),
    ]
    const posts: Record<string, unknown>[] = []
    await page.route("**/api/admin/codes", async (route: Route) => {
      const method = route.request().method()
      if (method === "GET") return route.fulfill({ json: { codes: rows } })
      if (method === "POST") {
        const body = route.request().postDataJSON()
        posts.push(body)
        rows.unshift(
          row({
            code: `HS-MADE000${posts.length}`,
            assigned_email: body.email,
            label: body.label,
            discount_pct: body.discountPct,
            discount_ngn: body.discountNgn,
            allow_collect: body.allowCollect,
          }),
        )
        return route.fulfill({ json: { code: `HS-MADE000${posts.length}` } })
      }
      return route.fulfill({ status: 500, json: { error: "not expected" } })
    })

    await page.goto("/admin/codes")
    await expect(page.getByRole("heading", { level: 1, name: M.pageTitle })).toBeVisible({ timeout: 60_000 })
    const list = page.getByRole("list", { name: M.pageTitle })
    await expect(list.getByRole("listitem")).toHaveCount(4)
    await expect(list.getByRole("listitem").filter({ hasText: "HS-UNUSED22" })).toContainText(M.unused)
    await expect(list.getByRole("listitem").filter({ hasText: "HS-ONORDER2" })).toContainText(M.onOrder("HAY-TEST-1"))
    await expect(list.getByRole("listitem").filter({ hasText: "HS-USEDONE2" })).toContainText(M.usedOn("HAY-TEST-2"))
    await expect(list.getByRole("listitem").filter({ hasText: "HS-OFFONE22" })).toContainText(M.turnedOff)
    // Only a code that can still be used is offered Turn off.
    await expect(page.getByRole("button", { name: `${M.turnOff} HS-UNUSED22` })).toBeVisible()
    await expect(page.getByRole("button", { name: `${M.turnOff} HS-ONORDER2` })).toBeVisible()
    await expect(page.getByRole("button", { name: `${M.turnOff} HS-USEDONE2` })).toHaveCount(0)
    await expect(page.getByRole("button", { name: `${M.turnOff} HS-OFFONE22` })).toHaveCount(0)

    // Checks before anything is sent.
    const make = page.getByRole("button", { name: M.makeCode })
    await make.click()
    await expect(page.getByRole("alert").filter({ hasText: M.enterEmail })).toBeVisible()
    await page.getByLabel(M.personEmail).fill("bola@example.test")
    await make.click()
    await expect(page.getByRole("alert").filter({ hasText: M.enterDiscount })).toBeVisible()
    await page.getByLabel(M.percentField).fill("150")
    await make.click()
    await expect(page.getByRole("alert").filter({ hasText: M.enterDiscount })).toBeVisible()
    expect(posts).toEqual([])

    // A percentage.
    await page.getByLabel(M.label).fill("Bola next door")
    await page.getByLabel(M.percentField).fill("15")
    await make.click()
    await expect(page.getByRole("status").filter({ hasText: M.newCodeMade("HS-MADE0001") })).toBeVisible()
    expect(posts[0]).toMatchObject({
      email: "bola@example.test",
      label: "Bola next door",
      discountPct: 15,
      discountNgn: null,
      allowCollect: true,
    })
    const made = list.getByRole("listitem").filter({ hasText: "HS-MADE0001" })
    await expect(made).toContainText("15% off")
    await expect(made).toContainText("bola@example.test")
    await expect(made).toContainText(M.unused)

    // A naira amount, without collection.
    await page.getByLabel(M.personEmail).fill("chi@example.test")
    await page.locator("label", { hasText: M.discountNaira }).click()
    await page.getByLabel(M.nairaField).fill("5000")
    await page.getByLabel(M.canCollect).uncheck()
    await make.click()
    await expect(page.getByRole("status").filter({ hasText: M.newCodeMade("HS-MADE0002") })).toBeVisible()
    expect(posts[1]).toMatchObject({ email: "chi@example.test", discountPct: null, discountNgn: 5000, allowCollect: false })
    const naira = list.getByRole("listitem").filter({ hasText: "HS-MADE0002" })
    await expect(naira).toContainText("5,000 off")
    await expect(naira).toContainText(M.collectNo)
  })

  test("turning a code off says which order still has the discount", async ({ page }) => {
    await signInAs(page, "admin")
    const rows = [row({ code: "HS-ONORDER2", status: "claimed", claimed_order_reference: "HAY-TEST-1" })]
    await page.route("**/api/admin/codes", async (route: Route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { codes: rows } })
      expect(route.request().postDataJSON()).toEqual({ code: "HS-ONORDER2" })
      rows[0] = row({ code: "HS-ONORDER2", status: "off", claimed_order_reference: "HAY-TEST-1" })
      return route.fulfill({ json: { turnedOff: true, claimedOrderReference: "HAY-TEST-1" } })
    })
    page.on("dialog", dialog => void dialog.accept())

    await page.goto("/admin/codes")
    await page.getByRole("button", { name: `${M.turnOff} HS-ONORDER2` }).click()
    await expect(page.getByRole("status").filter({ hasText: M.turnOffStillHasDiscount("HAY-TEST-1") })).toBeVisible()
    await expect(page.getByRole("listitem").filter({ hasText: "HS-ONORDER2" })).toContainText(M.turnedOff)
  })

  test("a sub admin has no Codes link and is sent away from the page", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole("link", { name: M.pageTitle, exact: true })).toHaveCount(0)

    await page.goto("/admin/codes")
    await page.waitForURL("**/admin/products", { timeout: 60_000 })
    await expect(page.getByRole("button", { name: M.makeCode })).toHaveCount(0)
  })

  test("the owner has a Codes link", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    // Codes lives in the sidebar's Marketing group, folded while on Orders.
    const marketing = page.getByRole("button", { name: "Marketing" })
    await expect(marketing).toHaveAttribute("aria-expanded", "false")
    await marketing.click()
    await expect(page.getByRole("link", { name: M.pageTitle, exact: true }).first()).toHaveAttribute("href", "/admin/codes")
  })
})
