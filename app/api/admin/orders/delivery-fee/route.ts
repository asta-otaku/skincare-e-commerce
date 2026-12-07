import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { errorResponse, jsonError, readJsonObject } from "@/lib/api-guard"
import {
  DELIVERY_FEE_MAX_NGN,
  DELIVERY_FEE_MIN_NGN,
  deliveryFeeUrl,
  feeRequestOf,
  loadFeeOrder,
  newFeeToken,
  saveFeeRequest,
} from "@/lib/delivery-fee"
import { sendDeliveryFeeRequest } from "@/lib/email/send"
import { rowToOrder } from "@/lib/supabase/orders"

/**
 * POST { reference, amountNgn, note? } — store owner only.
 * Sets the delivery fee for an arranged-after-order delivery and emails the customer a payment
 * link. Sending again updates the amount/note and re-sends the same link. Refused once paid,
 * for free (sale) deliveries, and for orders that aren't paid or are cancelled/refunded.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true })
    if (auth instanceof Response) return auth

    const body = await readJsonObject(request, 4_000)
    const reference = typeof body.reference === "string" ? body.reference.trim() : ""
    const amountNgn = Math.round(Number(body.amountNgn))
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : ""
    if (!reference || reference.length > 80) return jsonError("Invalid reference.", 400)
    if (!Number.isFinite(amountNgn) || amountNgn < DELIVERY_FEE_MIN_NGN || amountNgn > DELIVERY_FEE_MAX_NGN) {
      return jsonError(`Enter a fee between ₦${DELIVERY_FEE_MIN_NGN} and ₦${DELIVERY_FEE_MAX_NGN.toLocaleString("en-NG")}.`, 400)
    }

    const order = await loadFeeOrder(auth.db, reference)
    if (!order) return jsonError("Order not found.", 404)
    const delivery = order.shipping_address?.delivery
    if (delivery?.provider !== "manual") return jsonError("Only orders with delivery arranged after the order take a fee link.", 409)
    if (delivery.free) return jsonError("This order has free delivery (sale): no fee to charge.", 409)
    if (order.payment_status !== "paid") return jsonError("The order itself isn’t paid yet.", 409)
    if (order.status === "cancelled" || order.status === "refunded") return jsonError(`The order is ${order.status}.`, 409)

    const existing = feeRequestOf(order)
    if (existing?.status === "paid") return jsonError("The customer has already paid the delivery fee.", 409)

    const feeRequest = {
      ...(existing ?? {}),
      amountNgn,
      note: note || undefined,
      token: existing?.token ?? newFeeToken(),
      status: "sent" as const,
      sentAt: new Date().toISOString(),
    }
    if (!(await saveFeeRequest(auth.db, order, feeRequest))) {
      return jsonError("The order changed while you were editing it. Reload and try again.", 409)
    }

    const customer = rowToOrder(order).customer
    const payUrl = deliveryFeeUrl(reference, feeRequest.token)
    const mail = customer.email
      ? await sendDeliveryFeeRequest({ to: customer.email, name: customer.name, reference, amountNgn, note: feeRequest.note, payUrl })
      : { ok: false, error: "No customer email" }
    return NextResponse.json({ ok: true, emailed: mail.ok && !("skipped" in mail && mail.skipped), payUrl })
  } catch (err) {
    return errorResponse("admin/orders/delivery-fee", err, "Could not send the delivery fee link.")
  }
}
