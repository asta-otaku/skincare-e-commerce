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
  test("the form offers WhatsApp under the submit button", async ({ page }) => {
    await page.goto("/wholesale")
    const link = page.getByRole("link", { name: "Message us on WhatsApp" })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute("href", /^https:\/\/wa\.me\/\d+\?text=/)
    await expect(link).toHaveAttribute("target", "_blank")
    await expect(link).toHaveAttribute("rel", /noopener/)
    await expect(page.getByText(/Prefer to chat\?/)).toBeVisible()
  })

  test("after sending, the visitor is taken to WhatsApp with a short summary of the enquiry", async ({
    page,
    externalRequests,
  }) => {
    const posted: unknown[] = []
    // Stand in for wa.me so the test never leaves the machine.
    await page.route("https://wa.me/**", route =>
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

    // Client decision: redirect straight to WhatsApp after the enquiry is saved.
    await page.waitForURL(/^https:\/\/wa\.me\//)
    expect(posted).toHaveLength(1)
    const href = page.url()
    expect(href).toMatch(/^https:\/\/wa\.me\/\d+\?text=/)
    const text = new URL(href).searchParams.get("text")!
    expect(text).toContain(`Name: ${ENQUIRY.name}`)
    expect(text).toContain(`Business: ${ENQUIRY.business} (Retail Store)`)
    expect(text).toContain(`Looking for: ${ENQUIRY.notes}`)
    // Contact details already reached the team through the form.
    expect(text).not.toContain(ENQUIRY.email)
    expect(text).not.toContain(ENQUIRY.phone)
    // The only outside request is the (stubbed) WhatsApp hand-off itself.
    const others = externalRequests.filter(o => o !== "https://wa.me")
    externalRequests.length = 0
    externalRequests.push(...others)
  })
})
