import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { SUB_ADMIN_ORDER_WINDOW_DAYS, isWithinSubAdminWindow } from "@/lib/order-window"
import { errorResponse, jsonError, readJsonObject } from "@/lib/api-guard"

const WAYBILL = /^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/

/**
 * POST { reference, waybill } — record a GIG waybill the owner created in her own GIG account
 * (home delivery, fallback-price and arranged-after-order orders). The shipped email then
 * includes it. An empty waybill clears a mistake. Terminal-pickup orders use /api/admin/gig/book.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request)
    if (auth instanceof Response) return auth

    const body = await readJsonObject(request, 2_000)
    const reference = typeof body.reference === "string" ? body.reference.trim() : ""
    const waybill = typeof body.waybill === "string" ? body.waybill.trim().toUpperCase() : ""
    if (!reference || reference.length > 80) return jsonError("Invalid reference.", 400)
    if (waybill && !WAYBILL.test(waybill)) {
      return jsonError("A waybill is 4 to 40 letters, numbers or dashes.", 400)
    }

    const { data: order, error: readError } = await auth.db
      .from("orders")
      .select("shipping_address, payment_status, created_at, updated_at")
      .eq("reference", reference)
      .maybeSingle()
    if (readError) {
      console.error("[admin/orders/waybill] read:", readError.message)
      return jsonError("Could not load the order.", 500)
    }
    if (!order) return jsonError("Order not found.", 404)
    if (auth.role === "sub_admin" && !isWithinSubAdminWindow(order.created_at)) {
      return jsonError(`Sub admins can only act on orders from the last ${SUB_ADMIN_ORDER_WINDOW_DAYS} days.`, 403)
    }
    if (order.payment_status !== "paid") return jsonError("Only paid orders can have a waybill.", 409)

    const addr = (order.shipping_address ?? {}) as Record<string, unknown>
    const delivery = (addr.delivery ?? null) as Record<string, unknown> | null
    const gigOwnAccount = delivery?.provider === "gig" && (delivery.mode === "home" || delivery.fallback === true)
    if (!delivery || !(gigOwnAccount || delivery.provider === "manual")) {
      return jsonError("This order's delivery doesn't take a manual waybill.", 409)
    }

    const nextDelivery = { ...delivery }
    if (waybill) nextDelivery.waybill = waybill
    else delete nextDelivery.waybill

    // Compare-and-set on updated_at so a concurrent edit to the order isn't overwritten.
    const { data: updated, error } = await auth.db
      .from("orders")
      .update({
        shipping_address: { ...addr, delivery: nextDelivery },
        gig_waybill: waybill || null,
        updated_at: new Date().toISOString(),
      })
      .eq("reference", reference)
      .eq("updated_at", order.updated_at)
      .select("reference")
      .maybeSingle()
    if (error) {
      console.error("[admin/orders/waybill] update:", error.message)
      return jsonError("Could not save the waybill.", 500)
    }
    if (!updated) return jsonError("The order changed while you were editing it. Reload and try again.", 409)
    return NextResponse.json({ ok: true, waybill: waybill || null })
  } catch (err) {
    return errorResponse("admin/orders/waybill", err, "Could not save the waybill.")
  }
}
