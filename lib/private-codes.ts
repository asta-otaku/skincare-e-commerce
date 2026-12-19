/**
 * Private codes: the store owner gives one person (by email) a one-time code with their own
 * discount, which can also unlock "Collect from HAYDA SKINCo." and paying her directly.
 *
 * Client safe (no server imports). The one source of a code's state is the database
 * (private_code_status, claim_private_code, list_private_codes in migration 037); this file only
 * maps its answers to words and holds every word the feature shows.
 */
import type { DeliveryInfo, PaymentMethod } from "@/lib/orders"
import { formatPrice } from "@/lib/products"
import { OFFLINE_DELIVERY_PROVIDER } from "@/lib/offline-order"

export const PRIVATE_CODE_STATUSES = ["ok", "claimed", "used", "off", "expired", "invalid"] as const
export type PrivateCodeStatus = (typeof PRIVATE_CODE_STATUSES)[number]

/** `deliveryOptionId` for collection; the order route accepts it only with a collect code. */
export const COLLECT_OPTION_ID = "collect"

/** `paymentMethod` for paying HAYDA SKINCo. directly; the order route accepts it only with a private code. */
export const DIRECT_PAYMENT_METHOD = "direct" as const satisfies PaymentMethod

/** Written to `shipping_address.delivery` for a collect order; read by dispatch, emails and order pages. */
export const COLLECT_DELIVERY = { provider: "collect", feeNgn: 0 } as const satisfies DeliveryInfo

export const PRIVATE_CODE_MESSAGES = {
  // Code box and order route
  invalidCode: "Invalid promo code.",
  alreadyUsed: "This code has already been used.",
  claimedCode: "This code is on an earlier order that hasn’t been paid. Ask HAYDA SKINCo. for a new code.",
  zeroTotalOnline: "There’s nothing to pay online for this order. Choose “Pay HAYDA SKINCo. directly”.",
  needEmail: "Enter your email first, then apply this code.",
  collectNeedsCode: "Collect from HAYDA SKINCo. needs a private code. Choose another delivery option.",
  directNeedsCode: "Paying HAYDA SKINCo. directly needs a private code. Choose another payment method.",
  // Checkout
  collectTitle: "Collect from HAYDA SKINCo.",
  collectDetail: "No delivery fee. You collect your order from HAYDA SKINCo.",
  directTitle: "Pay HAYDA SKINCo. directly",
  directDetail: "By transfer or cash. Your order is confirmed once she records your payment.",
  placeOrder: "Place order",
  placingOrder: "Placing order…",
  directConfirmedTitle: "Order saved",
  directConfirmedBody: (reference: string) =>
    `Pay HAYDA SKINCo. directly and send your order number, ${reference}, with the payment. Your order is confirmed once your payment is recorded.`,
  whatsAppButton: "Message HAYDA SKINCo. on WhatsApp",
  whatsAppText: (reference: string) => `Hello, I've placed order ${reference} and I'm paying you directly.`,
  // Order pages and emails
  waitingForPayment: "Waiting for HAYDA SKINCo. to record your payment.",
  emailCollect: "You'll collect your order from HAYDA SKINCo.",
  adminCollect: "The customer collects this order from you. Nothing to send.",
  adminWaitingForPayment: "Waiting for payment to HAYDA SKINCo.",
  // "Order saved" email for an order paid directly
  directEmailSubject: (reference: string) => `Order ${reference} saved: pay HAYDA SKINCo. directly`,
  directEmailHeading: "Your order is saved",
  directEmailGreeting: (name: string) => `Hi ${name}`,
  directEmailStatus: "Awaiting payment",
  directEmailOrderNumber: "Order number",
  directEmailTotal: "Total",
  directEmailItems: "Your items",
  directEmailPreheader: (reference: string) =>
    `Order ${reference} is saved. Pay HAYDA SKINCo. directly to confirm it.`,
  // Shipped email for an order the customer collects
  readyToCollectSubject: (reference: string) => `Order ${reference} is ready to collect`,
  readyToCollectHeading: "Your order is ready to collect from HAYDA SKINCo.",
  readyToCollectSubtitle: "Packed with care and waiting for you.",
  readyToCollectStatus: "Ready to collect",
  readyToCollectEyebrow: "Collection update",
  readyToCollectLine: (reference: string) => `Order ${reference} is ready for you to collect.`,
  collectedSubject: (reference: string) => `Order ${reference} has been collected`,
  collectedHeading: "Order collected",
  collectedStatus: "Collected",
  collectedLine: (reference: string) =>
    `Order ${reference} has been collected. Thank you for shopping with HAYDA SKINCo.`,
  readyToCollectPreheader: (reference: string) => `Order ${reference} is ready to collect from HAYDA SKINCo.`,
  adminPrivateCodeFor: (who: string) => `Private code for ${who}`,
  // Owner's Codes page
  pageTitle: "Codes",
  newCode: "New code",
  personEmail: "Person's email",
  label: "Label (only you see this)",
  discount: "Discount",
  discountPercent: "Percent off",
  discountNaira: "Naira off",
  percentField: "Percentage (1 to 100)",
  nairaField: "Amount (₦)",
  canCollect: "Can collect from you",
  expiry: "Last day to use it (optional)",
  makeCode: "Make code",
  making: "Making…",
  unused: "Unused",
  onOrder: (reference: string) => `On order ${reference}`,
  used: "Used",
  usedOn: (reference: string) => `Used on ${reference}`,
  turnedOff: "Turned off",
  expired: "Expired",
  unknownStatus: "Unknown",
  turnOff: "Turn off",
  turnOffConfirm: "Turn this code off? Nobody can use it after that.",
  turnedOffDone: "Code turned off.",
  turnOffStillHasDiscount: (reference: string) =>
    `Order ${reference} still has this discount. Cancel that order if it shouldn't be paid.`,
  turnOffRefused: "This code can't be turned off. It may already be used.",
  copy: "Copy",
  copied: "Copied",
  shareOnWhatsApp: "Share on WhatsApp",
  shareText: (code: string) =>
    `Here's your HAYDA SKINCo. code: ${code}. Use it at checkout with the email you gave me. It works once.`,
  newCodeMade: (code: string) => `Code ${code} made.`,
  collectYes: "Collect: yes",
  collectNo: "Collect: no",
  expiresOn: (date: string) => `Last day ${date}`,
  noCodes: "No codes yet.",
  loading: "Loading codes…",
  loadFailed: "Could not load the codes. Try again.",
  unavailable: "Codes need the live store database, so they are not available in mock mode.",
  // Errors
  enterEmail: "Enter the person's email.",
  enterDiscount: "Enter a discount: a percentage from 1 to 100, or an amount in naira.",
  enterExpiry: "Enter the last day as a date, or leave it empty.",
  saveFailed: "Could not save the code. Try again.",
} as const

export type PrivateCodeUse = {
  /** The private code on the order, when there is one. */
  privateCode: { allowCollect: boolean } | null
  deliveryOptionId: string | null
  paymentMethod: string
  /** Known only after pricing: leave it out for the early check. */
  totalNgn?: number
}

/**
 * What a private code lets an order do, for the order route: collection only with a code that
 * allows it, paying directly only with a private code, and no online payment for a zero total
 * (Paystack cannot take it). `deliveryFeeNgn` is the fee for collection, else null (priced by the route).
 */
export function checkPrivateCodeUse(use: PrivateCodeUse): {
  error: string | null
  collect: boolean
  deliveryFeeNgn: number | null
} {
  const collect = use.deliveryOptionId === COLLECT_OPTION_ID
  const deliveryFeeNgn = collect ? COLLECT_DELIVERY.feeNgn : null
  const refuse = (error: string) => ({ error, collect, deliveryFeeNgn })
  if (collect && !use.privateCode?.allowCollect) return refuse(PRIVATE_CODE_MESSAGES.collectNeedsCode)
  if (use.paymentMethod === DIRECT_PAYMENT_METHOD && !use.privateCode) {
    return refuse(PRIVATE_CODE_MESSAGES.directNeedsCode)
  }
  if (use.privateCode && use.paymentMethod !== DIRECT_PAYMENT_METHOD && use.totalNgn !== undefined && use.totalNgn <= 0) {
    return refuse(PRIVATE_CODE_MESSAGES.zeroTotalOnline)
  }
  return { error: null, collect, deliveryFeeNgn }
}

export type StatusEmailKind = "normal" | "collect" | "none"

/**
 * Which email marking an order shipped or fulfilled sends, from its delivery snapshot: "collect" for an
 * order the customer collects from HAYDA SKINCo. (ready to collect, then collected, never on its way or
 * delivered), "none" for an order the owner recorded as collected in person (the customer already has
 * it), otherwise "normal".
 */
export function statusEmailKind(delivery: Pick<DeliveryInfo, "provider" | "method"> | null | undefined): StatusEmailKind {
  if (delivery?.provider === COLLECT_DELIVERY.provider) return "collect"
  if (delivery?.provider === OFFLINE_DELIVERY_PROVIDER && delivery.method === "pickup") return "none"
  return "normal"
}

/** The email a status change sends: null when none, else which one and whether it is the collect wording. */
export type StatusEmailPlan = { email: "shipped" | "fulfilled"; collect: boolean } | null

/** What marking an order `status` sends, from its delivery snapshot (see statusEmailKind). */
export function statusEmailPlan(
  status: string,
  delivery: Pick<DeliveryInfo, "provider" | "method"> | null | undefined,
): StatusEmailPlan {
  if (status !== "shipped" && status !== "fulfilled") return null
  const kind = statusEmailKind(delivery)
  return kind === "none" ? null : { email: status, collect: kind === "collect" }
}

/** The one place emails are shaped: trimmed, lower case. Every write and every check goes through it. */
export function normalizeEmail(email: unknown): string {
  return typeof email === "string" ? email.trim().toLowerCase() : ""
}

/** A private code is a promo code with an email set. */
export function isPrivateCode(row: { assigned_email?: string | null }): boolean {
  return Boolean(row.assigned_email)
}

/**
 * What the shopper is told for the database's answer; null when the code works. Holds no rule of
 * its own: the database decides the status. Anything it does not know reads as invalid.
 */
export function privateCodeWords(status: string): string | null {
  switch (status) {
    case "ok":
      return null
    case "claimed":
      return PRIVATE_CODE_MESSAGES.claimedCode
    case "used":
      return PRIVATE_CODE_MESSAGES.alreadyUsed
    default:
      return PRIVATE_CODE_MESSAGES.invalidCode
  }
}

/** What the owner's list says for the same answer. */
export function privateCodeAdminLabel(
  status: string,
  row: { claimed_order_reference?: string | null },
): string {
  const M = PRIVATE_CODE_MESSAGES
  const reference = row.claimed_order_reference
  switch (status) {
    case "ok":
      return M.unused
    case "claimed":
      return reference ? M.onOrder(reference) : M.unused
    case "used":
      return reference ? M.usedOn(reference) : M.used
    case "off":
      return M.turnedOff
    case "expired":
      return M.expired
    default:
      return M.unknownStatus
  }
}

/** A row of the owner's list (list_private_codes). */
export type PrivateCodeRow = {
  code: string
  assigned_email: string
  label: string | null
  discount_pct: number | null
  discount_ngn: number | null
  allow_collect: boolean
  claimed_order_reference: string | null
  expires_at: string | null
  created_at: string
  status: string
}

/** "10% off" or "₦5,000 off". */
export function privateCodeDiscountLabel(row: Pick<PrivateCodeRow, "discount_pct" | "discount_ngn">): string {
  return row.discount_ngn ? `${formatPrice(Number(row.discount_ngn))} off` : `${Number(row.discount_pct ?? 0)}% off`
}

// No 0, 1, I, L or O: a code read aloud or typed from a message is hard to get wrong.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
const CODE_LENGTH = 8

/** `HS-` plus 8 characters, from crypto.getRandomValues (no modulo bias). */
export function makePrivateCode(): string {
  const limit = 256 - (256 % CODE_ALPHABET.length)
  let out = ""
  while (out.length < CODE_LENGTH) {
    const bytes = new Uint8Array(CODE_LENGTH * 2)
    globalThis.crypto.getRandomValues(bytes)
    for (const b of bytes) {
      if (b < limit && out.length < CODE_LENGTH) out += CODE_ALPHABET[b % CODE_ALPHABET.length]
    }
  }
  return `HS-${out}`
}
