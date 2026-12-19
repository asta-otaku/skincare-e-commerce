import { test, expect } from "@playwright/test"
import { doublePaymentNotifyHtml } from "../lib/email/templates"
import { OFFLINE_ORDER_MESSAGES } from "../lib/offline-order"

/** The owner's "paid twice" notice (no browser: the template is rendered and read). */
test("the paid twice email shows the order, the amount and the Paystack reference, with no dash", () => {
  const html = doublePaymentNotifyHtml({
    reference: "HAY-TEST01-ABC123",
    amountNgn: 24500,
    paymentReference: "PSK-test-ref-01",
  })
  expect(html).toContain("Order HAY-TEST01-ABC123 was paid twice")
  expect(html).toContain("marked as paid outside the website")
  expect(html).toContain("24,500")
  expect(html).toContain("reference PSK-test-ref-01")
  expect(html).toContain(OFFLINE_ORDER_MESSAGES.paidTwiceReturnOne)
  expect(html).toContain("Return one payment: refund the online payment in your Paystack dashboard, or send the transfer back to the customer.")
  expect(html).toContain("The order has not been changed.")
  expect(html).not.toMatch(/[—–]/)
})

test("the paid twice email escapes what it is given", () => {
  const html = doublePaymentNotifyHtml({
    reference: "<b>X</b>",
    amountNgn: 1000,
    paymentReference: "<i>Y</i>",
  })
  expect(html).toContain("&lt;b&gt;X&lt;/b&gt;")
  expect(html).toContain("&lt;i&gt;Y&lt;/i&gt;")
  expect(html).not.toContain("<b>X</b>")
  expect(html).not.toContain("<i>Y</i>")
})
