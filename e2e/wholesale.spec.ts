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

  test("after sending, Continue on WhatsApp carries a short summary of the enquiry", async ({ page }) => {
    const posted: unknown[] = []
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

    await expect(page.getByRole("heading", { name: "Enquiry received" })).toBeVisible()
    expect(posted).toHaveLength(1)
    const cta = page.getByRole("link", { name: "Continue on WhatsApp" })
    await expect(cta).toBeVisible()
    await expect(cta).toHaveAttribute("target", "_blank")
    await expect(cta).toHaveAttribute("rel", "noopener noreferrer")
    const href = (await cta.getAttribute("href"))!
    expect(href).toMatch(/^https:\/\/wa\.me\/\d+\?text=/)
    const text = new URL(href).searchParams.get("text")!
    expect(text).toContain(`Name: ${ENQUIRY.name}`)
    expect(text).toContain(`Business: ${ENQUIRY.business} (Retail Store)`)
    expect(text).toContain(`Looking for: ${ENQUIRY.notes}`)
    // Contact details already reached the team through the form.
    expect(text).not.toContain(ENQUIRY.email)
    expect(text).not.toContain(ENQUIRY.phone)
    // No automatic hand-off: the visitor is still on the site.
    await expect(page).toHaveURL(/\/wholesale$/)
  })
})
