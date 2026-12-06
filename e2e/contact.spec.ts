import { test, expect, waitForHydration } from "./fixtures"

const TOPICS = ["Product advice", "Order or delivery", "Returns", "Wholesale", "Other"]

test.describe("contact form", () => {
  test("has the agreed fields, topics, button and FAQ link", async ({ page }) => {
    await page.goto("/contact")
    const form = page.locator("form", { has: page.getByRole("button", { name: "Send message" }) })
    await expect(form.getByLabel("Name", { exact: true })).toBeVisible()
    await expect(form.getByLabel("Email", { exact: true })).toBeVisible()
    await expect(form.getByLabel(/^Phone number/)).not.toHaveAttribute("required")
    await expect(form.getByLabel(/^Order number/)).not.toHaveAttribute("required")
    await expect(form.getByLabel("Message")).toHaveAttribute("required")
    const topic = form.getByLabel("Topic")
    await expect(topic).toHaveAttribute("required")
    const options = await topic.locator("option:not([disabled])").allTextContents()
    expect(options).toEqual(TOPICS)
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible()
    await expect(page.getByText("Looking for quick answers?")).toBeVisible()
    await expect(page.getByRole("link", { name: "Visit our FAQs." })).toHaveAttribute("href", "/faq")
  })

  test("sends every field and shows the confirmation", async ({ page }) => {
    const posted: Record<string, unknown>[] = []
    // Stubbed: the mock-mode server has no database, and nothing may be stored or emailed.
    await page.route("**/api/contact", async route => {
      posted.push(route.request().postDataJSON())
      await route.fulfill({ json: { ok: true } })
    })
    await page.goto("/contact")
    const form = page.locator("form", { has: page.getByRole("button", { name: "Send message" }) })
    const send = page.getByRole("button", { name: "Send message" })
    await waitForHydration(send)
    await form.getByLabel("Name", { exact: true }).fill("Test Customer")
    await form.getByLabel("Email", { exact: true }).fill("customer@example.test")
    await form.getByLabel(/^Phone number/).fill("+234 800 000 0000")
    await form.getByLabel("Topic").selectOption("Order or delivery")
    await form.getByLabel(/^Order number/).fill("HAY-TEST-0001")
    await form.getByLabel("Message").fill("Where is my parcel?")
    await send.click()
    await expect(page.getByText("Thank you! We've received your message and will reply within 24 hours.")).toBeVisible()
    expect(posted).toEqual([
      {
        name: "Test Customer",
        email: "customer@example.test",
        phone: "+234 800 000 0000",
        topic: "Order or delivery",
        orderNumber: "HAY-TEST-0001",
        message: "Where is my parcel?",
      },
    ])
    // The FAQ pointer stays under the confirmation too.
    await expect(page.getByRole("link", { name: "Visit our FAQs." })).toBeVisible()
  })
})

test.describe("contact API validation", () => {
  const base = { name: "Test Customer", email: "customer@example.test", message: "Hello" }

  test("rejects a topic outside the list", async ({ request }) => {
    const res = await request.post("/api/contact", {
      data: { ...base, topic: "Something else" },
      headers: { "x-forwarded-for": "198.51.100.11" },
    })
    expect(res.status()).toBe(400)
    expect((await res.json()).error).toBe("Please choose a topic.")
  })

  test("rejects an over-long order number and a malformed phone number", async ({ request }) => {
    const long = await request.post("/api/contact", {
      data: { ...base, topic: "Returns", orderNumber: "X".repeat(41) },
      headers: { "x-forwarded-for": "198.51.100.12" },
    })
    expect(long.status()).toBe(400)
    expect((await long.json()).error).toMatch(/Order number must be at most 40 characters/)

    const phone = await request.post("/api/contact", {
      data: { ...base, topic: "Returns", phone: "call me maybe" },
      headers: { "x-forwarded-for": "198.51.100.12" },
    })
    expect(phone.status()).toBe(400)
    expect((await phone.json()).error).toMatch(/valid phone number/)
  })
})
