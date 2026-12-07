import { createAdminClient } from "@/lib/supabase/admin"
import { SITE_HOLDING, holdingResponse } from "@/lib/holding"
import { allowMockCheckout, initializeTransaction, isPaystackConfigured } from "@/lib/paystack"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { getSiteUrl } from "@/lib/site"
import {
  addFeeAttempt,
  deliveryFeePath,
  feePayable,
  feeRequestOf,
  feeTokenMatches,
  loadFeeOrder,
  newFeePaymentReference,
} from "@/lib/delivery-fee"
import { rowToOrder } from "@/lib/supabase/orders"

/**
 * POST (plain form: reference, t) from /pay/delivery/<reference>: starts a Paystack payment
 * for the delivery fee and redirects there. Works without JavaScript. Errors redirect back to
 * the page with ?error=…, so the customer always lands on a readable page.
 */
export async function POST(request: Request) {
  if (SITE_HOLDING) return holdingResponse()
  const limited = await rateLimit(`delivery-fee-pay:${clientIp(request)}`, 10, 60_000)
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

  const form = await request.formData().catch(() => null)
  const reference = String(form?.get("reference") ?? "").trim().slice(0, 80)
  const token = String(form?.get("t") ?? "").trim().slice(0, 100)
  // Production returns to the canonical site; locally, to wherever the page was opened.
  const origin = process.env.NODE_ENV === "production" ? getSiteUrl() : new URL(request.url).origin
  const back = (error: string) =>
    Response.redirect(`${origin}${deliveryFeePath(reference, token)}&error=${error}`, 303)

  const db = createAdminClient()
  if (!db || !reference) return back("unavailable")

  const order = await loadFeeOrder(db, reference)
  const fr = feeRequestOf(order)
  if (!order || !fr || !feeTokenMatches(fr.token, token)) return back("invalid")
  if (!feePayable(order, fr)) return back("closed")

  const paymentRef = newFeePaymentReference(reference)
  if (!(await addFeeAttempt(db, order, fr, paymentRef))) return back("retry")

  const returnUrl = `${origin}${deliveryFeePath(reference, token)}`
  if (allowMockCheckout()) {
    return Response.redirect(`${returnUrl}&reference=${encodeURIComponent(paymentRef)}&mock=1`, 303)
  }
  if (!isPaystackConfigured()) return back("unavailable")

  const email = rowToOrder(order).customer.email
  if (!email) return back("unavailable")
  try {
    const tx = await initializeTransaction({
      email,
      amountNgn: fr.amountNgn,
      reference: paymentRef,
      callbackUrl: returnUrl,
      metadata: { type: "delivery_fee", order_reference: reference },
    })
    return Response.redirect(tx.authorization_url, 303)
  } catch (err) {
    console.error("[delivery-fee/pay] initialize:", err instanceof Error ? err.message : err)
    return back("unavailable")
  }
}
