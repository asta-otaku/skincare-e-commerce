import { test, expect, type Page } from "@playwright/test"
import { OFFLINE_ORDER_MESSAGES, checkAmountReceived } from "../../lib/offline-order"
import { orders as mockOrders } from "../../lib/orders"

/**
 * Admin flows in local mock mode (mock `next dev`; the admin session lives in localStorage).
 * Not covered: the real Supabase writes and RLS behind quick edit, and server-side role checks
 * (in mock mode the server has no session, so the sub-admin redirect here is the client guard;
 * the server-side redirect in the dashboard layout needs a real login).
 */
async function signInAs(page: Page, role: "admin" | "sub_admin") {
  await page.addInitScript(r => {
    localStorage.setItem("hayda_admin", JSON.stringify({ email: "e2e@example.test", name: "E2E", role: r, signedInAt: Date.now() }))
  }, role)
}

/** The admin layout scrolls `.admin-main`. */
const scrollTop = (page: Page) => page.locator(".admin-main").evaluate(el => el.scrollTop)

test.describe("admin (mock mode)", () => {
  test("a sub admin has no Dashboard and lands on Products", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto("/admin/dashboard")
    await page.waitForURL("**/admin/products", { timeout: 60_000 })
    await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible()
    await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Products" }).first()).toBeVisible()
  })

  test("a full admin still has the Dashboard", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto("/admin/products")
    await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole("link", { name: "Dashboard" }).first()).toBeVisible()
  })

  test("the sidebar folds into groups: the current page's group opens, and an opened group stays open", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    const group = (name: string) => page.getByRole("button", { name, exact: true })
    await expect(group("Sales")).toHaveAttribute("aria-expanded", "true")
    await expect(group("Catalog")).toHaveAttribute("aria-expanded", "false")
    await expect(page.getByRole("link", { name: "Brands" })).toHaveCount(0)

    await group("Catalog").click()
    await expect(page.getByRole("link", { name: "Brands" })).toBeVisible()
    await page.reload()
    await expect(group("Catalog")).toHaveAttribute("aria-expanded", "true", { timeout: 60_000 })
    await expect(page.getByRole("link", { name: "Brands" })).toBeVisible()
  })

  test("a sub admin's sidebar has only the groups with their pages", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto("/admin/products")
    await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible({ timeout: 60_000 })
    const nav = page.locator("aside nav")
    await expect(nav.locator("button[aria-expanded]")).toHaveText(["Sales", "Catalog", "Marketing"])
  })

  test("quick edit changes discount and stock in place, and validates stock", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto("/admin/products")
    const edit = page.getByRole("button", { name: /^Quick edit discount and stock for / }).first()
    await expect(edit).toBeVisible({ timeout: 60_000 })
    const name = ((await edit.getAttribute("aria-label")) ?? "").replace("Quick edit discount and stock for ", "")
    await edit.click()

    const dialog = page.getByRole("dialog", { name: "Quick edit" })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(name)

    await dialog.getByLabel("Stock quantity").fill("-1")
    await dialog.getByRole("button", { name: "Save" }).click()
    await expect(dialog.getByRole("alert")).toHaveText("Stock must be a whole number, 0 or more.")

    await dialog.getByLabel("Discount (%)").fill("15")
    await dialog.getByLabel("Stock quantity").fill("7")
    await dialog.getByRole("button", { name: "Save" }).click()
    await expect(dialog).toBeHidden()

    const row = page.locator("tr").filter({ hasText: name }).first()
    await expect(row).toContainText("−15%")
    await expect(row).toContainText("(7)")
  })

  test("returning from an edit page reopens the list with the same search and scroll", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 560 })
    await signInAs(page, "admin")
    await page.goto("/admin/products?archive=all")
    const search = page.getByPlaceholder("Search by name, brand, category…")
    await expect(search).toBeVisible({ timeout: 60_000 })
    await search.fill("e")
    await expect(page).toHaveURL(/[?&]q=e(&|$)/)
    // Wait for the list to settle on the new URL (the router applies the query change async).
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem("admin-list:/admin/products")))
      .toContain("q=e")
    await expect(page.getByRole("link", { name: "Edit product" }).first()).toBeVisible()

    await page.locator(".admin-main").evaluate(el => el.scrollTo({ top: 240 }))
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(200)
    const before = await scrollTop(page)

    await page.getByRole("link", { name: "Edit product" }).last().click()
    await page.waitForURL(/\/admin\/products\/.+\/edit/, { timeout: 60_000 })
    await page.getByRole("button", { name: /Products/ }).first().click()

    await page.waitForURL(/\/admin\/products\?/)
    expect(new URL(page.url()).searchParams.get("q")).toBe("e")
    expect(new URL(page.url()).searchParams.get("archive")).toBe("all")
    await expect(search).toHaveValue("e")
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(before - 30)
  })

  // Mock orders are dated relative to now: ORD-8842, 8841, 8840, 8839 and 8836 fall inside the
  // last 7 days; ORD-8838 (12 days), 8837 (20 days) and 8835 (35 days) are older.
  test("a sub admin sees only the last 7 days of orders, without range or export controls", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId("sub-admin-orders-note")).toHaveText(
      "Showing orders from the last 7 days. Older orders are available to full admins.",
    )
    await expect(page.getByRole("button", { name: /^Last (month|2 months|3 months)$/ })).toHaveCount(0)
    await expect(page.getByRole("button", { name: /Dispatch sheet/ })).toHaveCount(0)
    await expect(page.getByText("ORD-8842").first()).toBeVisible()
    for (const old of ["ORD-8838", "ORD-8837", "ORD-8835"]) await expect(page.getByText(old)).toHaveCount(0)
  })

  test("a sub admin opening an older order gets a not-available state, not an error", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto("/admin/orders/ORD-8838")
    await expect(page.getByTestId("order-not-available")).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText("Order not available")).toBeVisible()
    await expect(page.getByRole("link", { name: "Back to orders" })).toHaveAttribute("href", /\/admin\/orders/)
    // An order inside the window still opens.
    await page.goto("/admin/orders/ORD-8842")
    await expect(page.getByText("ORD-8842").first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId("order-not-available")).toHaveCount(0)
  })

  test("a full admin keeps the month range, export and older orders", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId("sub-admin-orders-note")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Last month" })).toBeVisible()
    await expect(page.getByText("ORD-8838").first()).toBeVisible()
    await page.goto("/admin/orders/ORD-8835")
    await expect(page.getByText("ORD-8835").first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId("order-not-available")).toHaveCount(0)
  })

  test("Processing tab: select paid orders and mark them shipped in one go", async ({ page }) => {
    await signInAs(page, "admin")
    // Mock mode has no server session, so the status route is stubbed; this checks the UI contract.
    let posted: { references?: string[]; status?: string } | null = null
    await page.route("**/api/admin/orders/status", async route => {
      posted = route.request().postDataJSON()
      const refs = posted?.references ?? []
      await route.fulfill({
        json: { ok: true, results: refs.map((reference, i) => (i === 0 ? { reference, ok: true } : { reference, ok: false, message: "Order not found." })) },
      })
    })
    await page.goto("/admin/orders?status=processing&months=3")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    const bar = page.getByTestId("bulk-ship-bar")
    await expect(bar).toBeVisible()
    await expect(bar.getByRole("button", { name: "Mark as shipped" })).toBeDisabled()
    await bar.getByLabel("Select all on this page").check()
    const button = bar.getByRole("button", { name: /^Mark \d+ as shipped$/ })
    await expect(button).toBeEnabled()
    page.once("dialog", d => d.accept())
    await button.click()
    await expect(page.getByRole("alert").filter({ hasText: "marked shipped" })).toContainText(/1 marked shipped\. Not changed: .*Order not found\./)
    expect(posted!.status).toBe("shipped")
    expect(posted!.references!.length).toBeGreaterThan(1)
  })

  test("Dispatch sheet downloads the processing orders as CSV", async ({ page }) => {
    await signInAs(page, "admin")
    let requested = ""
    await page.route("**/api/admin/orders/dispatch**", async route => {
      requested = route.request().url()
      await route.fulfill({
        body: "\uFEFFGroup,Reference\r\n",
        headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="dispatch-processing-2026-12-07.csv"' },
      })
    })
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    const download = page.waitForEvent("download")
    await page.getByTestId("dispatch-sheet").click()
    expect((await download).suggestedFilename()).toBe("dispatch-processing-2026-12-07.csv")
    expect(requested).toContain("status=processing")
  })

  test("journal editor Back returns to the filtered journal list", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto("/admin/journals?status=published&q=a")
    const edit = page.locator('a[href^="/admin/journals/"][href$="/edit"]').first()
    await expect(edit).toBeVisible({ timeout: 60_000 })
    await edit.click()
    await page.waitForURL(/\/admin\/journals\/.+\/edit/, { timeout: 60_000 })
    await page.getByRole("button", { name: /Journal/ }).first().click()
    await page.waitForURL(/\/admin\/journals\?/)
    const url = new URL(page.url())
    expect(url.searchParams.get("status")).toBe("published")
    expect(url.searchParams.get("q")).toBe("a")
  })

  // Mock mode has no admin session on the server, so the route is stubbed; the real refusals
  // (owner only, amount, stock) are checked by hand on staging.
  test("New order: needs a payment method, and shows the mismatch when the amount differs from the total", async ({ page }) => {
    await signInAs(page, "admin")
    let saves = 0
    await page.route("**/api/admin/orders/create", async route => {
      const body = route.request().postDataJSON()
      if (!body.preview) {
        saves++
        return route.fulfill({ status: 500, json: { error: "not expected" } })
      }
      const line = body.items[0]
      await route.fulfill({
        json: {
          lines: [{ productId: line.productId, name: "Niacinamide 10% + Zinc 1%", price: 3800, quantity: line.quantity }],
          subtotal: 3800 * line.quantity,
          deliveryFee: body.delivery.feeNgn,
          discount: 0,
          total: 3800 * line.quantity + body.delivery.feeNgn,
        },
      })
    })

    await page.goto("/admin/orders")
    await page.getByRole("link", { name: OFFLINE_ORDER_MESSAGES.newOrderButton }).click()
    await expect(page.getByRole("heading", { level: 1, name: OFFLINE_ORDER_MESSAGES.pageTitle })).toBeVisible({ timeout: 60_000 })

    await page.getByLabel(OFFLINE_ORDER_MESSAGES.searchProducts).fill("Niacinamide")
    await page.getByRole("button", { name: `${OFFLINE_ORDER_MESSAGES.add} Niacinamide 10% + Zinc 1%` }).click()
    await expect(page.getByTestId("order-total")).toContainText("3,800")

    await page.getByLabel(OFFLINE_ORDER_MESSAGES.firstName).fill("Test")
    await page.getByLabel(OFFLINE_ORDER_MESSAGES.lastName).fill("Customer")
    await page.getByLabel(OFFLINE_ORDER_MESSAGES.email).fill("customer@example.test")
    await page.getByLabel(OFFLINE_ORDER_MESSAGES.phone).fill("08000000000")
    await page.getByLabel(OFFLINE_ORDER_MESSAGES.amountReceived).fill("3800")

    const save = page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.save })
    await save.click()
    await expect(page.getByRole("alert").filter({ hasText: OFFLINE_ORDER_MESSAGES.noMethod })).toBeVisible()

    await page.locator("label", { hasText: "Bank Transfer" }).click()
    await expect(page.getByRole("alert").filter({ hasText: OFFLINE_ORDER_MESSAGES.noMethod })).toHaveCount(0)

    await page.getByLabel(OFFLINE_ORDER_MESSAGES.amountReceived).fill("3000")
    const mismatch = checkAmountReceived(3800, 3000)!
    await expect(page.getByRole("alert").filter({ hasText: "does not match the order total" })).toHaveText(mismatch)
    await save.click()
    await expect(page.getByRole("alert").filter({ hasText: "does not match the order total" })).toHaveCount(1)
    expect(saves).toBe(0)
  })

  test("a sub admin sees no New order link", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto("/admin/orders")
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId("sub-admin-orders-note")).toBeVisible()
    await expect(page.getByRole("link", { name: OFFLINE_ORDER_MESSAGES.newOrderButton })).toHaveCount(0)
  })

  // The mock unpaid pending order and a paid one. The real refusals (owner only, amount, stock)
  // are the route's and are checked by hand on staging.
  const UNPAID = mockOrders.find(o => o.id === "ORD-8836")!
  const PAID = mockOrders.find(o => o.id === "ORD-8842")!

  test("Mark as paid: the owner sees the button on an unpaid pending order and not on a paid one", async ({ page }) => {
    await signInAs(page, "admin")
    await page.goto(`/admin/orders/${UNPAID.id}`)
    await expect(page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidButton })).toBeVisible({ timeout: 60_000 })

    await page.goto(`/admin/orders/${PAID.id}`)
    await expect(page.getByRole("heading", { level: 1, name: PAID.id })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidButton })).toHaveCount(0)
  })

  test("Mark as paid: a sub admin never sees the button", async ({ page }) => {
    await signInAs(page, "sub_admin")
    await page.goto(`/admin/orders/${UNPAID.id}`)
    await expect(page.getByRole("heading", { level: 1, name: UNPAID.id })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidButton })).toHaveCount(0)
  })

  test("Mark as paid: needs a payment method, and shows the mismatch when the amount differs from the total", async ({ page }) => {
    await signInAs(page, "admin")
    let saves = 0
    await page.route("**/api/admin/orders/mark-paid", async route => {
      saves++
      await route.fulfill({ status: 500, json: { error: "not expected" } })
    })
    await page.goto(`/admin/orders/${UNPAID.id}`)
    await page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidButton }).click()
    await expect(page.getByRole("heading", { name: OFFLINE_ORDER_MESSAGES.markPaidTitle })).toBeVisible()
    await expect(page.getByText(/^Order total: /)).toBeVisible()

    await page.getByLabel(OFFLINE_ORDER_MESSAGES.amountReceived).fill("100")
    const save = page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidSave })
    await save.click()
    await expect(page.getByRole("alert").filter({ hasText: OFFLINE_ORDER_MESSAGES.noMethod })).toBeVisible()

    await page.locator("label", { hasText: "Bank Transfer" }).click()
    await expect(page.getByRole("alert").filter({ hasText: OFFLINE_ORDER_MESSAGES.noMethod })).toHaveCount(0)
    const mismatch = checkAmountReceived(UNPAID.total, 100)!
    await expect(page.getByRole("alert").filter({ hasText: "does not match the order total" })).toHaveText(mismatch)
    await save.click()
    await expect(page.getByRole("alert").filter({ hasText: "does not match the order total" })).toHaveCount(1)
    expect(saves).toBe(0)

    await page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidCancel }).click()
    await expect(page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidButton })).toBeVisible()
  })

  test("Mark as paid: a 409 about the customer paying online shows in the page notice, not only in the form", async ({ page }) => {
    await signInAs(page, "admin")
    let posted: { reference?: string; payment?: { method?: string; amountNgn?: number } } | null = null
    await page.route("**/api/admin/orders/mark-paid", async route => {
      posted = route.request().postDataJSON()
      await route.fulfill({ status: 409, json: { error: OFFLINE_ORDER_MESSAGES.paidOnlineAtSameTime } })
    })
    await page.goto(`/admin/orders/${UNPAID.id}`)
    await page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidButton }).click()
    await page.locator("label", { hasText: "Bank Transfer" }).click()
    await page.getByLabel(OFFLINE_ORDER_MESSAGES.amountReceived).fill(String(UNPAID.total))
    await page.getByRole("button", { name: OFFLINE_ORDER_MESSAGES.markPaidSave }).click()

    // The page's own notice (it has a Dismiss button) outlives the form, which closes on a 409.
    const notice = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Dismiss" }) })
    await expect(notice).toContainText(OFFLINE_ORDER_MESSAGES.paidOnlineAtSameTime)
    await expect(page.getByRole("heading", { name: OFFLINE_ORDER_MESSAGES.markPaidTitle })).toHaveCount(0)
    expect(posted).toMatchObject({
      reference: UNPAID.reference,
      payment: { method: "bank_transfer", amountNgn: UNPAID.total },
    })
  })
})
