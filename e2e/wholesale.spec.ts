import { test, expect, waitForHydration } from "./fixtures"

/** Synthetic enquiry; the API is stubbed, so nothing is stored or emailed. */
const ENQUIRY = {
  name: "Test Buyer",
  business: "Example Beauty Store",
  email: "buyer@example.test",
  phone: "+234 800 000 0000",
  notes: "CeraVe cleansers and COSRX serums for the shop shelf.",
}

test.describe("wholesale enquiry and WhatsApp", () => {
  test("the form has no separate WhatsApp chat link (client, Dec 2026)", async ({ page }) => {
    await page.goto("/wholesale")
    await expect(page.getByRole("button", { name: "Submit Enquiry" })).toBeVisible()
    await expect(page.getByText(/Prefer to chat\?/)).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Message us on WhatsApp" })).toHaveCount(0)
  })

  test("after sending, the visitor is taken to the wholesale WhatsApp group", async ({
    page,
    externalRequests,
  }) => {
    const posted: unknown[] = []
    // Stand in for WhatsApp so the test never leaves the machine.
    await page.route("https://chat.whatsapp.com/**", route =>
      route.fulfill({ contentType: "text/html", body: "<title>WhatsApp stub</title>" }),
    )
    await page.route("**/api/wholesale", async route => {
      posted.push(route.request().postDataJSON())
      await route.fulfill({ json: { ok: true } })
    })
    await page.goto("/wholesale")
    const submit = page.getByRole("button", { name: "Submit Enquiry" })
    await waitForHydration(submit)
    const form = page.locator("form", { has: submit })
    await form.getByLabel("Full Name").fill(ENQUIRY.name)
    await form.getByLabel("Business Name").fill(ENQUIRY.business)
    await form.getByLabel("Email Address").fill(ENQUIRY.email)
    await form.getByLabel("Phone Number").fill(ENQUIRY.phone)
    await form.getByLabel("Business Type").selectOption("Retail Store")
    await form.getByLabel("Monthly Order Volume").selectOption({ index: 2 })
    await form.getByLabel("Additional Notes").fill(ENQUIRY.notes)
    await submit.click()

    // Client decision: redirect straight to the wholesale group after the enquiry is saved.
    await page.waitForURL("https://chat.whatsapp.com/KaMLrYKfQHWJCxiMcQjoQh")
    expect(posted).toHaveLength(1)
    // The only outside request is the (stubbed) WhatsApp hand-off itself.
    const others = externalRequests.filter(o => o !== "https://chat.whatsapp.com")
    externalRequests.length = 0
    externalRequests.push(...others)
  })
})
