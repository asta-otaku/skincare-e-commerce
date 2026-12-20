/**
 * Rules and words for orders the store owner records for payments made outside the website.
 * No server imports: the "New order" page and /api/admin/orders/create both use this file.
 */
import { formatPrice } from "@/lib/products"
import type { PaymentMethod } from "@/lib/orders"

export const ORDER_SOURCES = ["checkout", "admin"] as const
export type OrderSource = (typeof ORDER_SOURCES)[number]

/** Names come from PAYMENT_METHOD_LABELS (lib/orders.ts). */
export const OFFLINE_PAYMENT_METHODS = [
  "bank_transfer",
  "cash",
  "pos",
] as const satisfies readonly PaymentMethod[]
export type OfflinePaymentMethod = (typeof OFFLINE_PAYMENT_METHODS)[number]

/** Written to `shipping_address.delivery.provider` by the route; read by lib/dispatch.ts. */
export const OFFLINE_DELIVERY_PROVIDER = "offline"

export const OFFLINE_DELIVERY_METHODS = [
  { value: "pickup", label: "Collected in person" },
  { value: "rider", label: "Rider (arranged by store)" },
  { value: "courier", label: "Courier (arranged by store)" },
] as const
export type OfflineDeliveryMethod = (typeof OFFLINE_DELIVERY_METHODS)[number]["value"]

export const OFFLINE_ORDER_MESSAGES = {
  newOrderButton: "New order",
  pageTitle: "New order (paid outside the website)",
  sectionItems: "Items",
  sectionCustomer: "Customer",
  sectionDelivery: "Delivery",
  sectionPayment: "Payment",
  searchProducts: "Search products",
  add: "Add",
  quantity: "Quantity",
  size: "Size",
  remove: "Remove",
  noItems: "No items yet. Search for a product to add it.",
  noResults: (search: string) => `No products match “${search}”.`,
  firstName: "Customer's first name",
  lastName: "Customer's last name",
  email: "Customer's email",
  emailHint: "If this email has an account, the order shows there and earns points.",
  phone: "Customer's phone",
  address: "Delivery address (optional)",
  city: "City (optional)",
  state: "State (optional)",
  subtotal: "Subtotal",
  delivery: "Delivery",
  agreedDiscount: "Agreed discount",
  orderTotal: "Order total",
  workingOutTotal: "Working out the total…",
  previewFailed: "Could not work out the total. Check your connection and try again.",
  saving: "Saving…",
  deliveryFee: "Delivery fee (₦)",
  amountReceived: "Amount received (₦)",
  paymentReference: "Payment reference (optional)",
  note: "Note (optional)",
  agreedDiscountField: "Agreed discount (₦, optional)",
  sendEmail: "Send the customer an order confirmation email",
  save: "Save paid order",
  saved: (reference: string) => `Order ${reference} saved as paid.`,
  noMethod: "Choose how the customer paid.",
  noProducts: "Add at least one product.",
  saveFailed: "The order was not saved. Nothing was charged or taken from stock. Please try again.",
  alreadySaved: "This order was already saved.",
  detailRecordedBy: "Recorded by the store owner",
  detailPaymentReference: "Payment reference",
  detailNote: "Note",
  detailAmountReceived: "Amount received",
  dispatchGroup: "Recorded by owner",
  deliveryFeePaid: (fee: string) => `${fee} paid`,
  deliveryNoFee: "No delivery fee",
  deliveryCollected: "The customer collected this order. Nothing to send.",
  deliveryRider: "Send this order with your rider.",
  deliveryCourier: "Send this order with your courier.",
  emailCollected: "You collected your order in person.",
  emailArranged: "We’ll deliver your order as arranged with you.",
  markPaidButton: "Mark as paid outside the website",
  awaitingPayment: "This order isn’t paid yet. If the customer paid you another way, record it here.",
  markPaidTitle: "Record a payment made outside the website",
  markPaidHint: (total: string) => `Order total: ${total}`,
  markPaidSave: "Save as paid",
  markPaidCancel: "Cancel",
  markedPaid: "Marked as paid. Stock and points are updated.",
  markedPaidNoAccount: "Marked as paid. Stock is updated.",
  alreadyPaid: "This order is already paid.",
  orderChanged: "This order changed while you were on the page. Reload and try again.",
  cannotMarkPaid: "Only pending, unpaid orders can be marked as paid.",
  recordUnconfirmed: "Unconfirmed: check this payment",
  markedPaidUnconfirmed: "Marked as paid, but the record couldn’t be confirmed. Reload this order and check it.",
  paymentNotConfirmed:
    "Could not confirm whether the payment was recorded. Reload this order and check it before trying again.",
  noteNotSaved: (note: string) => `Payment recorded, but the note wasn’t saved. Your note: ${note}`,
  paidOnlineAtSameTime:
    "The customer paid online at the same moment. This order is paid by Paystack, so don’t record the transfer. Return the transfer to the customer.",
  checkPaystack:
    "Marked as paid, but Paystack didn’t answer when we checked for an online payment. Check this order in your Paystack dashboard: if the customer also paid online, return one payment.",
  paidTwiceReturnOne:
    "Return one payment: refund the online payment in your Paystack dashboard, or send the transfer back to the customer.",
  amountMismatch: (amountNgn: number, totalNgn: number) =>
    `The amount received (${formatPrice(amountNgn)}) does not match the order total (${formatPrice(totalNgn)}). Check the items, delivery fee or discount.`,
} as const

/** The mismatch message when the amount received is not exactly the order total, else null. */
export function checkAmountReceived(total: number, amount: number): string | null {
  return amount === total ? null : OFFLINE_ORDER_MESSAGES.amountMismatch(amount, total)
}

/**
 * Whether an order can be marked as paid outside the website: payment unpaid or failed, status
 * pending. The one rule for the order page's button and /api/admin/orders/mark-paid. Reads either
 * the page's `paymentStatus` ("pending" means unpaid) or the database's `payment_status`.
 */
export function canMarkPaid(order: { status: string; paymentStatus: string }): boolean {
  return order.status === "pending" && ["pending", "unpaid", "failed"].includes(order.paymentStatus)
}

/**
 * Whether the owner's payment record on an order can be trusted: orders the owner created always
 * carry one, and a record on a checkout order counts only once it has `settledAt` (written when the
 * payment was settled). `record` is the order's `offline_payment`. The one rule for the order page
 * and the Paystack webhook's paid-twice notice.
 */
export function hasTrustedOfflineRecord(source: unknown, record: unknown): boolean {
  if (source === "admin") return true
  return Boolean(record && typeof record === "object" && (record as { settledAt?: unknown }).settledAt)
}

/** How long an unsettled owner record is treated as a request still running (the same wait mark-paid uses before it takes a stamp over). */
export const UNSETTLED_RECORD_WAIT_MS = 5 * 60 * 1000

/**
 * What the Paystack webhook does about the owner's payment record on a paid order: "notify" (tell the
 * owner it was paid twice), "retry" (an unsettled record that may belong to a request still running:
 * answer with an error so Paystack asks again) or "ignore" (no record, or the owner was already told).
 * An unsettled record older than the wait is treated as a real payment record.
 */
export function offlineRecordNotice(source: unknown, record: unknown, nowMs: number): "notify" | "retry" | "ignore" {
  if (!record || typeof record !== "object") return "ignore"
  const r = record as { doublePaidNotifiedAt?: unknown; recordedAt?: unknown }
  if (r.doublePaidNotifiedAt) return "ignore"
  if (hasTrustedOfflineRecord(source, record)) return "notify"
  const recordedAt = typeof r.recordedAt === "string" ? Date.parse(r.recordedAt) : NaN
  return Number.isFinite(recordedAt) && nowMs - recordedAt < UNSETTLED_RECORD_WAIT_MS ? "retry" : "notify"
}

/**
 * The pattern for a case insensitive email match with `ilike`, or null when the email cannot be
 * matched safely. `%`, `_` and `\` are escaped; PostgREST also treats `*` as a wildcard in `ilike`,
 * so an email with one matches nothing.
 */
export function emailLikePattern(email: string): string | null {
  const clean = email.trim()
  if (!clean || clean.includes("*")) return null
  return clean.replace(/[\\%_]/g, "\\$&")
}
