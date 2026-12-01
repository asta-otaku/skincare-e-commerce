import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { createAdminServerClient } from "@/lib/supabase/server"
import { SUB_ADMIN_ORDER_WINDOW_DAYS, isWithinSubAdminWindow } from "@/lib/order-window"
import { captureTerminalShipment } from "@/lib/gig/shipment"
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

/**
 * Book a GIG terminal-pickup shipment for a paid order (admin only).
 *
 * Call this AFTER topping up the GIG wallet — capture debits it. It is idempotent:
 * an order that already has a waybill returns that waybill without re-booking.
 */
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
      console.error("[admin/gig/book] read:", readError.message)
      return jsonError("Could not load the order.", 500)
    }
    if (!order) return jsonError("Order not found.", 404)

    if (role === "sub_admin" && !isWithinSubAdminWindow(order.created_at)) {
      return jsonError(`Sub admins can only act on orders from the last ${SUB_ADMIN_ORDER_WINDOW_DAYS} days.`, 403)
    }

    if (order.payment_status !== "paid") {
      return jsonError("Only paid orders can be booked.", 409)
    }

    const addr = (order.shipping_address ?? {}) as Record<string, unknown>
    const delivery = (addr.delivery ?? {}) as Record<string, unknown>
    if (delivery.provider !== "gig") {
      return jsonError("This order is not a GIG delivery.", 409)
    }

    // Idempotent: already booked.
    const existing = (delivery.waybill as string) || (order.gig_waybill as string) || ""
    if (existing) {
      return NextResponse.json({ ok: true, waybill: existing, alreadyBooked: true })
    }

    const stationId = Number(delivery.stationId)
    const serviceCentreId = Number(delivery.serviceCentreId)
    if (!Number.isFinite(stationId) || !Number.isFinite(serviceCentreId)) {
      return jsonError("Order is missing its GIG terminal details.", 409)
    }

    const receiverName = [addr.firstName, addr.lastName].filter(Boolean).join(" ").trim()
    const receiverPhone = String(addr.phone ?? "").trim()
    const receiverAddress = [addr.address, addr.apartment, addr.city, addr.state]
      .filter(Boolean)
      .join(", ")
    if (!receiverPhone) {
      return jsonError("The customer has no phone number, which GIG requires to book.", 409)
    }

    const units = Array.isArray(order.items)
      ? order.items.reduce((s: number, i: { quantity?: number }) => s + (Number(i.quantity) || 0), 0)
      : 1

    let waybill: string
    try {
      waybill = await captureTerminalShipment({
        receiverName: receiverName || "Customer",
        receiverPhone,
        receiverAddress: receiverAddress || String(addr.address ?? ""),
        stationId,
        serviceCentreId,
        cart: { units: Math.max(1, units), subtotalNgn: Number(order.subtotal) || 0 },
      })
    } catch (err) {
      const msg = err instanceof GigApiError ? err.message : "GIG booking failed"
      console.error("[admin/gig/book] capture:", msg)
      // Surface GIG's message (e.g. insufficient wallet) so the admin knows to top up.
      return jsonError(`GIG booking failed: ${msg}`, 502)
    }

    // Store the waybill in the JSON snapshot (always works) + the column (if migrated).
    const mergedAddr = { ...addr, delivery: { ...delivery, waybill } }
    const { error: updErr } = await db
      .from("orders")
      .update({ shipping_address: mergedAddr, gig_waybill: waybill, updated_at: new Date().toISOString() })
      .eq("reference", reference)
    if (updErr) {
      // Likely the gig_waybill column isn't migrated yet — retry with JSON only so we don't lose the waybill.
      const { error: jsonOnlyErr } = await db
        .from("orders")
        .update({ shipping_address: mergedAddr, updated_at: new Date().toISOString() })
        .eq("reference", reference)
      if (jsonOnlyErr) {
        console.error("[admin/gig/book] save waybill:", jsonOnlyErr.message)
        // The shipment IS booked at GIG; report the waybill so it isn't lost.
        return NextResponse.json(
          { ok: false, waybill, saveFailed: true, error: "Booked at GIG, but saving the waybill failed. Record it: " + waybill },
          { status: 500 },
        )
      }
    }

    return NextResponse.json({ ok: true, waybill })
  } catch (err) {
    return errorResponse("admin/gig/book", err, "Booking failed.")
  }
}
