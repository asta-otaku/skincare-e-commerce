import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { createAdminServerClient } from "@/lib/supabase/server"
import { SUB_ADMIN_ORDER_WINDOW_DAYS, isWithinSubAdminWindow } from "@/lib/order-window"
import { cancelShipment } from "@/lib/gig/shipment"
import { isGigConfigured, GigApiError } from "@/lib/gig/client"
import {
  errorResponse,
  forbiddenOrigin,
  isSameOriginRequest,
  jsonError,
  readJsonObject,
  stringField,
} from "@/lib/api-guard"

async function storeRole(
  userClient: NonNullable<Awaited<ReturnType<typeof createAdminServerClient>>>,
  userId: string,
): Promise<"admin" | "sub_admin" | null> {
  const db = createAdminClient() ?? userClient
  const { data: profile } = await db
    .from("profiles")
    .select("role, is_suspended")
    .eq("id", userId)
    .maybeSingle()
  if (!profile || profile.is_suspended) return null
  return profile.role === "admin" || profile.role === "sub_admin" ? profile.role : null
}

/** Cancel a booked GIG shipment for an order (admin only). Clears the waybill so it can be re-booked. */
export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request)) return forbiddenOrigin()

    const adminAuth = await createAdminServerClient()
    if (!adminAuth) return jsonError("Auth not configured.", 503)
    const { data: { user } } = await adminAuth.auth.getUser()
    if (!user) return jsonError("Unauthorized.", 401)
    const role = await storeRole(adminAuth, user.id)
    if (!role) return jsonError("Forbidden.", 403)
    if (!isGigConfigured()) return jsonError("GIG is not configured.", 503)

    const body = await readJsonObject(request, 2_000)
    const reference = stringField(body, "reference", 80, "Reference")
    if (!reference) return jsonError("Invalid reference.", 400)

    const db = createAdminClient() ?? adminAuth
    const { data: order, error: readError } = await db
      .from("orders")
      .select("*")
      .eq("reference", reference)
      .maybeSingle()
    if (readError) {
      console.error("[admin/gig/cancel] read:", readError.message)
      return jsonError("Could not load the order.", 500)
    }
    if (!order) return jsonError("Order not found.", 404)
    if (role === "sub_admin" && !isWithinSubAdminWindow(order.created_at)) {
      return jsonError(`Sub admins can only act on orders from the last ${SUB_ADMIN_ORDER_WINDOW_DAYS} days.`, 403)
    }

    const addr = (order.shipping_address ?? {}) as Record<string, unknown>
    const delivery = (addr.delivery ?? {}) as Record<string, unknown>
    const waybill = (delivery.waybill as string) || (order.gig_waybill as string) || ""
    if (!waybill) return jsonError("This order has no booked shipment to cancel.", 409)

    let returnWaybill: string | undefined
    try {
      const res = await cancelShipment(waybill)
      returnWaybill = res.returnWaybill
    } catch (err) {
      const msg = err instanceof GigApiError ? err.message : "GIG cancellation failed"
      console.error("[admin/gig/cancel] cancel:", msg)
      return jsonError(`GIG cancellation failed: ${msg}`, 502)
    }

    // Clear the waybill so the order can be re-booked; keep a returnWaybill if one was issued.
    const nextDelivery = { ...delivery }
    delete nextDelivery.waybill
    if (returnWaybill) nextDelivery.returnWaybill = returnWaybill
    const mergedAddr = { ...addr, delivery: nextDelivery }

    const { error: updErr } = await db
      .from("orders")
      .update({ shipping_address: mergedAddr, gig_waybill: null, updated_at: new Date().toISOString() })
      .eq("reference", reference)
    if (updErr) {
      const { error: jsonOnlyErr } = await db
        .from("orders")
        .update({ shipping_address: mergedAddr, updated_at: new Date().toISOString() })
        .eq("reference", reference)
      if (jsonOnlyErr) {
        console.error("[admin/gig/cancel] clear waybill:", jsonOnlyErr.message)
        return NextResponse.json(
          { ok: false, cancelled: true, returnWaybill, error: "Cancelled at GIG, but clearing the waybill failed." },
          { status: 500 },
        )
      }
    }

    return NextResponse.json({ ok: true, cancelled: true, returnWaybill })
  } catch (err) {
    return errorResponse("admin/gig/cancel", err, "Cancellation failed.")
  }
}
