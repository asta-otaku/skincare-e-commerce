/**
 * Delivery fee paid after the order (server only).
 *
 * For orders whose delivery is arranged after checkout (rest of Oyo, GIG unavailable, outside
 * Nigeria), the owner sets the fee in the admin. The customer gets an email with a link to
 * /pay/delivery/<order reference>?t=<token>, pays with Paystack, and the order's
 * shipping_address.delivery.feeRequest is marked paid (by the return page or the webhook).
 * The order's own total and payment are untouched.
 */
import { randomBytes, timingSafeEqual } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { getSiteUrl } from "@/lib/site"
import { paystackAmountMatches, verifyTransaction } from "@/lib/paystack"
import type { DeliveryFeeRequest } from "@/lib/orders"

export const DELIVERY_FEE_MIN_NGN = 100
export const DELIVERY_FEE_MAX_NGN = 500_000
const MAX_ATTEMPTS = 10

export function newFeeToken(): string {
  return randomBytes(24).toString("base64url")
}

export function feeTokenMatches(stored: string | undefined, given: string | undefined | null): boolean {
  if (!stored || !given) return false
  const a = Buffer.from(stored)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function deliveryFeePath(orderReference: string, token: string): string {
  return `/pay/delivery/${encodeURIComponent(orderReference)}?t=${encodeURIComponent(token)}`
}

export function deliveryFeeUrl(orderReference: string, token: string): string {
  return `${getSiteUrl()}${deliveryFeePath(orderReference, token)}`
}

/** Paystack reference for one payment attempt: DLV-<order reference>-<random>. */
export function newFeePaymentReference(orderReference: string): string {
  const rand = randomBytes(4).toString("hex").toUpperCase()
  return `DLV-${orderReference}-${rand}`
}

export function isFeePaymentReference(ref: string): boolean {
  return /^DLV-.+-[0-9A-F]{8}$/.test(ref)
}

/** The order reference inside a DLV- payment reference, or null. */
export function orderReferenceFromFeePayment(ref: string): string | null {
  const m = /^DLV-(.+)-[0-9A-F]{8}$/.exec(ref)
  return m ? m[1] : null
}

export type FeeOrder = {
  reference: string
  status: string
  payment_status: string
  guest_email: string | null
  updated_at: string
  shipping_address: Record<string, unknown> & { delivery?: Record<string, unknown> & { feeRequest?: DeliveryFeeRequest } }
}

export async function loadFeeOrder(db: SupabaseClient, orderReference: string): Promise<FeeOrder | null> {
  // The signal opts out of Next's fetch memoization: the pay page reads the order, records the
  // payment, then reads it again in the same render, and must not get the first result back.
  const { data, error } = await db
    .from("orders")
    .select("reference, status, payment_status, guest_email, updated_at, shipping_address")
    .eq("reference", orderReference)
    .abortSignal(new AbortController().signal)
    .maybeSingle()
  if (error) {
    console.error("[delivery-fee] load:", error.message)
    return null
  }
  return (data as FeeOrder | null) ?? null
}

export function feeRequestOf(order: FeeOrder | null): DeliveryFeeRequest | null {
  const fr = order?.shipping_address?.delivery?.feeRequest
  return fr && typeof fr === "object" && typeof fr.token === "string" ? fr : null
}

/** An order whose fee can still be paid through its link. */
export function feePayable(order: FeeOrder, fr: DeliveryFeeRequest): boolean {
  return fr.status === "sent" && order.payment_status === "paid" && !["cancelled", "refunded"].includes(order.status)
}

/** Writes a new feeRequest, compare-and-set on updated_at. Returns false if the order changed. */
export async function saveFeeRequest(db: SupabaseClient, order: FeeOrder, feeRequest: DeliveryFeeRequest): Promise<boolean> {
  const addr = order.shipping_address ?? {}
  const delivery = { ...(addr.delivery ?? {}), feeRequest }
  const { data, error } = await db
    .from("orders")
    .update({ shipping_address: { ...addr, delivery }, updated_at: new Date().toISOString() })
    .eq("reference", order.reference)
    .eq("updated_at", order.updated_at)
    .select("reference")
    .maybeSingle()
  if (error) {
    console.error("[delivery-fee] save:", error.message)
    return false
  }
  return Boolean(data)
}

/** Records a payment attempt (keeps the last few). */
export async function addFeeAttempt(db: SupabaseClient, order: FeeOrder, fr: DeliveryFeeRequest, paymentRef: string) {
  const attempts = [...(fr.attempts ?? []), paymentRef].slice(-MAX_ATTEMPTS)
  return saveFeeRequest(db, order, { ...fr, attempts })
}

export type ConfirmResult =
  | { ok: true; already?: boolean; amountNgn: number; orderReference: string }
  | { ok: false; reason: string }

/**
 * Confirms a DLV- payment: the attempt must belong to the order, and Paystack must say it
 * succeeded for exactly the requested amount (never trust the redirect or webhook body).
 * Idempotent. `mock` (dev only, see allowMockCheckout) skips the Paystack check.
 */
export async function confirmDeliveryFeePayment(
  db: SupabaseClient,
  paymentRef: string,
  opts: { mock?: boolean } = {},
): Promise<ConfirmResult> {
  const orderReference = orderReferenceFromFeePayment(paymentRef)
  if (!orderReference) return { ok: false, reason: "Not a delivery fee payment." }

  for (let tries = 0; tries < 3; tries++) {
    const order = await loadFeeOrder(db, orderReference)
    const fr = feeRequestOf(order)
    if (!order || !fr) return { ok: false, reason: "No delivery fee request for this order." }
    if (fr.status === "paid") return { ok: true, already: true, amountNgn: fr.amountNgn, orderReference }
    if (!(fr.attempts ?? []).includes(paymentRef)) return { ok: false, reason: "Unknown payment for this order." }

    if (!opts.mock) {
      const tx = await verifyTransaction(paymentRef)
      if (tx.status !== "success") return { ok: false, reason: `Payment not completed (${tx.status}).` }
      if (!paystackAmountMatches(tx, fr.amountNgn)) {
        console.error(`[delivery-fee] amount mismatch ref=${paymentRef} paystack=${tx.amount} ${tx.currency ?? "?"}`)
        return { ok: false, reason: "The amount paid doesn’t match the delivery fee. We’ll be in touch." }
      }
    }

    const saved = await saveFeeRequest(db, order, {
      ...fr,
      status: "paid",
      paidAt: new Date().toISOString(),
      paidReference: paymentRef,
    })
    if (saved) return { ok: true, amountNgn: fr.amountNgn, orderReference }
    // The order changed between read and write (e.g. the webhook and the return page at once): retry.
  }
  return { ok: false, reason: "Could not record the payment. Please refresh this page." }
}
