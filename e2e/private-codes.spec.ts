import { test, expect } from "@playwright/test"
import {
  COLLECT_DELIVERY,
  COLLECT_OPTION_ID,
  DIRECT_PAYMENT_METHOD,
  PRIVATE_CODE_MESSAGES as M,
  PRIVATE_CODE_STATUSES,
  checkPrivateCodeUse,
  isPrivateCode,
  makePrivateCode,
  normalizeEmail,
  privateCodeAdminLabel,
  privateCodeDiscountLabel,
  privateCodeWords,
  statusEmailKind,
  statusEmailPlan,
} from "../lib/private-codes"
import { directOrderSavedHtml, orderFulfilledHtml, orderShippedHtml } from "../lib/email/templates"
import { OFFLINE_DELIVERY_PROVIDER } from "../lib/offline-order"
import { DISPATCH_COLUMNS, dispatchCsv, dispatchGroup } from "../lib/dispatch"
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type Order } from "../lib/orders"

/**
 * Private codes: the rules and words in lib/private-codes.ts, no browser. The state of a code is
 * decided by the database (migration 037), so these tests cover only what this file holds: how
 * the database's answer becomes words, how emails are shaped, and how codes are made.
 * Synthetic data only.
 */

test("the database's answers map to the shopper's words", () => {
  expect(privateCodeWords("ok")).toBeNull()
  expect(privateCodeWords("claimed")).toBe(
    "This code is on an earlier order that hasn’t been paid. Ask HAYDA SKINCo. for a new code.",
  )
  expect(privateCodeWords("used")).toBe("This code has already been used.")
  expect(privateCodeWords("invalid")).toBe("Invalid promo code.")
  expect(privateCodeWords("off")).toBe("Invalid promo code.")
  expect(privateCodeWords("expired")).toBe("Invalid promo code.")
  // Nothing the database might answer in future can read as usable.
  expect(privateCodeWords("something else")).toBe("Invalid promo code.")
  expect(privateCodeWords("")).toBe("Invalid promo code.")
  // Every status has a mapping; only "ok" works.
  expect(PRIVATE_CODE_STATUSES.filter(s => privateCodeWords(s) === null)).toEqual(["ok"])
})

test("the database's answers map to the owner's list words", () => {
  const free = { claimed_order_reference: null }
  const held = { claimed_order_reference: "HAY-TEST-1" }
  expect(privateCodeAdminLabel("ok", free)).toBe("Unused")
  expect(privateCodeAdminLabel("claimed", held)).toBe("On order HAY-TEST-1")
  expect(privateCodeAdminLabel("used", held)).toBe("Used on HAY-TEST-1")
  expect(privateCodeAdminLabel("used", free)).toBe("Used")
  expect(privateCodeAdminLabel("off", free)).toBe("Turned off")
  expect(privateCodeAdminLabel("expired", free)).toBe("Expired")
  expect(privateCodeAdminLabel("something else", free)).toBe("Unknown")
})

test("emails are shaped in one place: another email is another person, the same email in any case is the same", () => {
  const made = normalizeEmail("ada@example.test")
  expect(normalizeEmail("  Ada@Example.TEST ")).toBe(made)
  expect(normalizeEmail("ADA@EXAMPLE.TEST\n")).toBe(made)
  expect(normalizeEmail("bola@example.test")).not.toBe(made)
  expect(normalizeEmail(undefined)).toBe("")
  expect(normalizeEmail(42)).toBe("")
  // What the database gets for the other person is refused with the generic words.
  expect(privateCodeWords("invalid")).toBe(M.invalidCode)
})

test("a private code is a promo code with an email set", () => {
  expect(isPrivateCode({ assigned_email: "ada@example.test" })).toBe(true)
  expect(isPrivateCode({ assigned_email: null })).toBe(false)
  expect(isPrivateCode({ assigned_email: "" })).toBe(false)
  expect(isPrivateCode({})).toBe(false)
})

test("codes are HS- plus 8 characters from an alphabet without lookalikes, and do not repeat", () => {
  const seen = new Set<string>()
  for (let i = 0; i < 500; i++) {
    const code = makePrivateCode()
    expect(code).toMatch(/^HS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/)
    seen.add(code)
  }
  expect(seen.size).toBe(500)
})

test("the discount reads as a percentage or an amount", () => {
  expect(privateCodeDiscountLabel({ discount_pct: 15, discount_ngn: null })).toBe("15% off")
  expect(privateCodeDiscountLabel({ discount_pct: null, discount_ngn: 5000 })).toContain("5,000 off")
})

test("collect and pay-directly values are the ones the order types list", () => {
  expect(COLLECT_OPTION_ID).toBe("collect")
  expect(COLLECT_DELIVERY).toEqual({ provider: "collect", feeNgn: 0 })
  expect(PAYMENT_METHODS).toContain(DIRECT_PAYMENT_METHOD)
  expect(PAYMENT_METHOD_LABELS[DIRECT_PAYMENT_METHOD]).toBe("Paying HAYDA SKINCo. directly")
  // The label is shown on unpaid orders too, so it must not claim a payment was made.
  expect(PAYMENT_METHOD_LABELS[DIRECT_PAYMENT_METHOD]).not.toMatch(/paid/i)
})

test("words people see have no em or en dashes, and say what the plan says", () => {
  const sample = Object.values(M).map(v => (typeof v === "function" ? v("HAY-TEST-1") : v))
  for (const text of sample) expect(text).not.toMatch(/[—–]/)
  expect(M.collectTitle).toBe("Collect from HAYDA SKINCo.")
  expect(M.directTitle).toBe("Pay HAYDA SKINCo. directly")
  expect(M.needEmail).toBe("Enter your email first, then apply this code.")
  expect(M.shareText("HS-ABCD2345")).toBe(
    "Here's your HAYDA SKINCo. code: HS-ABCD2345. Use it at checkout with the email you gave me. It works once.",
  )
})

test("an order collected from the owner has its own dispatch group and option", () => {
  const order: Order = {
    id: "id-1",
    reference: "HAY-TEST-1",
    customer: { id: "c", name: "Test Customer", email: "test@example.test", initials: "TC" },
    items: [{ productId: "p", name: "Serum", image: "", category: "serum", price: 10_000, quantity: 1 }],
    shippingAddress: {
      firstName: "Test",
      lastName: "Customer",
      address: "1 Test Street",
      city: "Ibadan",
      state: "Oyo",
      zip: "",
      country: "Nigeria",
      delivery: { ...COLLECT_DELIVERY },
    },
    shippingMethod: COLLECT_OPTION_ID,
    shippingCost: 0,
    subtotal: 10_000,
    tax: 0,
    total: 10_000,
    status: "processing",
    paymentStatus: "paid",
    paymentMethod: "bank_transfer",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  }
  expect(dispatchGroup(order)).toBe("Collect from HAYDA SKINCo.")
  const cols = dispatchCsv([order]).slice(1).trimEnd().split("\r\n")[1].split(",")
  expect(cols[DISPATCH_COLUMNS.indexOf("Group")]).toBe("Collect from HAYDA SKINCo.")
  expect(cols[DISPATCH_COLUMNS.indexOf("Delivery option")]).toBe("Collect from HAYDA SKINCo.")
})

test.describe("what a private code lets an order do (the order route's gate)", () => {
  const collectCode = { allowCollect: true }
  const discountOnly = { allowCollect: false }
  const base = { deliveryOptionId: null, paymentMethod: "card" }

  test("collection only with a code that allows it, and it costs nothing", () => {
    const collect = { ...base, deliveryOptionId: COLLECT_OPTION_ID }
    expect(checkPrivateCodeUse({ ...collect, privateCode: null }).error).toBe(M.collectNeedsCode)
    expect(checkPrivateCodeUse({ ...collect, privateCode: discountOnly }).error).toBe(M.collectNeedsCode)
    const ok = checkPrivateCodeUse({ ...collect, privateCode: collectCode })
    expect(ok).toEqual({ error: null, collect: true, deliveryFeeNgn: 0 })
    // Any other delivery option is priced by the route.
    expect(checkPrivateCodeUse({ ...base, deliveryOptionId: "gig:4:540", privateCode: collectCode })).toEqual({
      error: null,
      collect: false,
      deliveryFeeNgn: null,
    })
  })

  test("paying directly only with a private code", () => {
    const direct = { ...base, paymentMethod: DIRECT_PAYMENT_METHOD }
    expect(checkPrivateCodeUse({ ...direct, privateCode: null }).error).toBe(M.directNeedsCode)
    expect(checkPrivateCodeUse({ ...direct, privateCode: discountOnly }).error).toBeNull()
    expect(checkPrivateCodeUse({ ...base, privateCode: null }).error).toBeNull()
  })

  test("a zero total cannot go to Paystack with a private code, and only then", () => {
    expect(checkPrivateCodeUse({ ...base, privateCode: discountOnly, totalNgn: 0 }).error).toBe(M.zeroTotalOnline)
    expect(M.zeroTotalOnline).toBe("There’s nothing to pay online for this order. Choose “Pay HAYDA SKINCo. directly”.")
    // Paying directly is fine at zero; a total above zero is fine online.
    expect(
      checkPrivateCodeUse({ ...base, paymentMethod: DIRECT_PAYMENT_METHOD, privateCode: discountOnly, totalNgn: 0 }).error,
    ).toBeNull()
    expect(checkPrivateCodeUse({ ...base, privateCode: discountOnly, totalNgn: 1 }).error).toBeNull()
    // Public codes (no private code) are unchanged, and the early check has no total.
    expect(checkPrivateCodeUse({ ...base, privateCode: null, totalNgn: 0 }).error).toBeNull()
    expect(checkPrivateCodeUse({ ...base, privateCode: discountOnly }).error).toBeNull()
  })
})

test.describe("emails for orders the customer pays for or collects", () => {
  const items = [{ name: "Test Serum", quantity: 2, price: 6_250, image: "/placeholder.svg" }]

  test("the order saved email shows the order, total and how to pay, with no dashes", () => {
    const html = directOrderSavedHtml({
      name: "Test Customer",
      reference: "HAY-TEST-1",
      items,
      total: 12_500,
    })
    expect(html).toContain("HAY-TEST-1")
    expect(html).toContain("₦12,500")
    expect(html).toContain("Test Serum")
    expect(html).toContain("Your order is saved")
    const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ")
    expect(text).toContain(
      "Pay HAYDA SKINCo. directly and send your order number, HAY-TEST-1, with the payment. Your order is confirmed once your payment is recorded.",
    )
    expect(html).not.toMatch(/[—–]/)
    expect(M.directEmailSubject("HAY-TEST-1")).toBe("Order HAY-TEST-1 saved: pay HAYDA SKINCo. directly")
  })

  test("the WhatsApp button is there only with a link", () => {
    const base = { name: "Test Customer", reference: "HAY-TEST-1", items, total: 12_500 }
    expect(directOrderSavedHtml(base)).not.toContain(M.whatsAppButton)
    const html = directOrderSavedHtml({ ...base, whatsAppUrl: "https://wa.me/2340000000000?text=Hello" })
    expect(html).toContain(M.whatsAppButton)
    expect(html).toContain("https://wa.me/2340000000000?text=Hello")
  })

  test("which shipped or fulfilled email an order gets comes from its delivery snapshot", () => {
    expect(statusEmailKind({ provider: "gig" })).toBe("normal")
    expect(statusEmailKind({ provider: "rider" })).toBe("normal")
    expect(statusEmailKind({ provider: "manual" })).toBe("normal")
    expect(statusEmailKind(undefined)).toBe("normal")
    expect(statusEmailKind(COLLECT_DELIVERY)).toBe("collect")
    expect(statusEmailKind({ provider: OFFLINE_DELIVERY_PROVIDER, method: "pickup" })).toBe("none")
    expect(statusEmailKind({ provider: OFFLINE_DELIVERY_PROVIDER, method: "rider" })).toBe("normal")
    expect(statusEmailKind({ provider: OFFLINE_DELIVERY_PROVIDER, method: "courier" })).toBe("normal")
  })

  test("the shipped email for a collected order says ready to collect, not on its way", () => {
    const collect = orderShippedHtml({ name: "Test Customer", reference: "HAY-TEST-1", items, readyToCollect: true })
    expect(collect).toContain("Your order is ready to collect from HAYDA SKINCo.")
    expect(collect).toContain("HAY-TEST-1")
    expect(collect).not.toMatch(/on its way|heading to you|left our care/i)
    expect(collect).not.toMatch(/[—–]/)
    const normal = orderShippedHtml({ name: "Test Customer", reference: "HAY-TEST-1", items })
    expect(normal).toContain("Your order is on its way")
    expect(M.readyToCollectSubject("HAY-TEST-1")).toBe("Order HAY-TEST-1 is ready to collect")
  })

  test("the fulfilled email for a collected order says collected, not delivered", () => {
    const collected = orderFulfilledHtml({ name: "Test Customer", reference: "HAY-TEST-1", items, collected: true })
    const text = collected.replace(/<[^>]+>/g, "").replace(/\s+/g, " ")
    expect(text).toContain("Order HAY-TEST-1 has been collected. Thank you for shopping with HAYDA SKINCo.")
    expect(collected).not.toMatch(/delivered|arrived|with you/i)
    expect(collected).not.toMatch(/[—–]/)
    const normal = orderFulfilledHtml({ name: "Test Customer", reference: "HAY-TEST-1", items })
    expect(normal).toContain("marked as delivered")
    expect(M.collectedSubject("HAY-TEST-1")).toBe("Order HAY-TEST-1 has been collected")
  })

  test("marking an order shipped or fulfilled sends the email its delivery calls for, or none", () => {
    const pickup = { provider: OFFLINE_DELIVERY_PROVIDER, method: "pickup" } as const
    for (const status of ["shipped", "fulfilled"]) {
      expect(statusEmailPlan(status, pickup)).toBeNull()
      expect(statusEmailPlan(status, COLLECT_DELIVERY)).toEqual({ email: status, collect: true })
      expect(statusEmailPlan(status, { provider: "gig" })).toEqual({ email: status, collect: false })
      expect(statusEmailPlan(status, { provider: OFFLINE_DELIVERY_PROVIDER, method: "rider" })).toEqual({ email: status, collect: false })
    }
    for (const status of ["pending", "processing", "cancelled", "refunded"]) {
      expect(statusEmailPlan(status, { provider: "gig" })).toBeNull()
    }
  })
})
