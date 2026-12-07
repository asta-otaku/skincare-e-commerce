import { test, expect } from "@playwright/test"
import {
  deliveryFeePath,
  feeTokenMatches,
  isFeePaymentReference,
  newFeePaymentReference,
  newFeeToken,
  orderReferenceFromFeePayment,
} from "../lib/delivery-fee"
import { deliveryFeeRequestHtml } from "../lib/email/templates"
import { dispatchCsv } from "../lib/dispatch"
import type { Order } from "../lib/orders"

/**
 * Delivery fee paid after the order (lib/delivery-fee.ts). Pure checks plus the public page's
 * refusal path; the Paystack and Supabase round trip needs real keys and is not covered here.
 */

test.describe("delivery fee link helpers", () => {
  test("payment references carry the order reference and are recognised", () => {
    const ref = newFeePaymentReference("HAY-MABC12-XYZ789")
    expect(ref).toMatch(/^DLV-HAY-MABC12-XYZ789-[0-9A-F]{8}$/)
    expect(isFeePaymentReference(ref)).toBe(true)
    expect(orderReferenceFromFeePayment(ref)).toBe("HAY-MABC12-XYZ789")
    expect(isFeePaymentReference("HAY-MABC12-XYZ789")).toBe(false)
    expect(orderReferenceFromFeePayment("DLV-nope")).toBeNull()
  })

  test("tokens are long, random and compared exactly", () => {
    const a = newFeeToken()
    const b = newFeeToken()
    expect(a).not.toBe(b)
    expect(a.length).toBeGreaterThanOrEqual(32)
    expect(feeTokenMatches(a, a)).toBe(true)
    expect(feeTokenMatches(a, b)).toBe(false)
    expect(feeTokenMatches(a, a.slice(0, -1))).toBe(false)
    expect(feeTokenMatches(undefined, a)).toBe(false)
    expect(feeTokenMatches(a, null)).toBe(false)
  })

  test("the link path encodes the reference and token", () => {
    expect(deliveryFeePath("HAY-1", "a+b/c")).toBe("/pay/delivery/HAY-1?t=a%2Bb%2Fc")
  })

  test("the customer email shows the fee and link, and escapes the note", () => {
    const html = deliveryFeeRequestHtml({
      name: "Ada",
      reference: "HAY-1",
      amountNgn: 4500,
      note: "<b>Arrives</b> in 3 days",
      payUrl: "https://www.haydaskinco.com/pay/delivery/HAY-1?t=abc",
    })
    expect(html).toContain("4,500")
    expect(html).toContain("https://www.haydaskinco.com/pay/delivery/HAY-1?t=abc")
    expect(html).toContain("&lt;b&gt;Arrives&lt;/b&gt;")
    expect(html).not.toContain("<b>Arrives</b>")
  })

  test("the dispatch sheet shows the requested fee and whether it's paid", () => {
    const base = {
      id: "HAY-1", reference: "HAY-1",
      customer: { id: "g", name: "A B", email: "a@example.com", initials: "AB" },
      items: [], shippingMethod: "manual", shippingCost: 0, subtotal: 1, tax: 0, total: 1,
      status: "processing", paymentStatus: "paid", paymentMethod: "card",
      createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
    } as const
    const order = (status: "sent" | "paid"): Order => ({
      ...base,
      items: [],
      shippingAddress: {
        firstName: "A", lastName: "B", address: "1 Road", city: "Ogbomoso", state: "Oyo", zip: "", country: "Nigeria",
        delivery: { provider: "manual", zone: "manual", feeRequest: { amountNgn: 4500, token: "t", status, sentAt: "2026-12-02T00:00:00Z" } },
      },
    })
    expect(dispatchCsv([order("sent")])).toContain("4500 (link sent, not paid)")
    expect(dispatchCsv([order("paid")])).toContain("4500 (paid by link)")
  })
})

test("a payment link with a wrong token shows a not-valid page, without order details", async ({ page }) => {
  await page.goto("/pay/delivery/HAY-TEST-0001?t=wrong")
  await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible()
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/)
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer")
})
