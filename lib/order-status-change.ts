/**
 * Order status changes (server only), shared by single and bulk updates in
 * app/api/admin/orders/status. The transition table is mirrored for the UI in
 * components/admin-order-status.ts; this file is the source of truth.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { sendOrderFulfilled, sendOrderShipped } from "@/lib/email/send"
import { rowToOrder } from "@/lib/supabase/orders"
import type { OrderStatus } from "@/lib/orders"
import { statusEmailPlan } from "@/lib/private-codes"
import { SUB_ADMIN_ORDER_WINDOW_DAYS, isWithinSubAdminWindow } from "@/lib/order-window"
import type { StoreRole } from "@/lib/admin-request"

export const ALL_STATUSES: OrderStatus[] = ["pending", "processing", "shipped", "fulfilled", "cancelled", "refunded"]

/**
 * Allowed status moves. Owners can widen this table.
 * `NEEDS_PAID` targets also require orders.payment_status = 'paid'.
 */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["processing", "cancelled"],
  processing: ["shipped", "cancelled", "refunded"],
  shipped: ["fulfilled", "processing", "refunded"],
  fulfilled: ["shipped", "refunded"],
  cancelled: ["pending", "refunded"],
  refunded: [],
}
const NEEDS_PAID: OrderStatus[] = ["processing", "shipped", "fulfilled", "refunded"]

export type StatusChangeResult =
  | { ok: true; unchanged?: boolean; emailed?: boolean }
  | { ok: false; status: number; message: string }

const fail = (status: number, message: string): StatusChangeResult => ({ ok: false, status, message })

/** Moves one order to `status`, then emails the customer for shipped/fulfilled. */
export async function changeOrderStatus(
  db: SupabaseClient,
  role: StoreRole,
  reference: string,
  status: OrderStatus,
): Promise<StatusChangeResult> {
  const { data: current, error: readError } = await db
    .from("orders")
    .select("status, payment_status, created_at")
    .eq("reference", reference)
    .maybeSingle()
  if (readError) {
    console.error("[order-status] read:", readError.message)
    return fail(500, "Could not load the order.")
  }
  if (!current) return fail(404, "Order not found.")
  // Sub admins may act only on orders inside their window (the same rule RLS applies to reads;
  // this runs with the service role, so it checks here).
  if (role === "sub_admin" && !isWithinSubAdminWindow(current.created_at)) {
    return fail(403, `Sub admins can only update orders from the last ${SUB_ADMIN_ORDER_WINDOW_DAYS} days.`)
  }

  const from = current.status as OrderStatus
  if (from === status) return { ok: true, unchanged: true }
  if (!(TRANSITIONS[from] ?? []).includes(status)) {
    return fail(409, `An order cannot move from ${from} to ${status}.`)
  }
  if (NEEDS_PAID.includes(status) && current.payment_status !== "paid") {
    return fail(409, `Only paid orders can be marked ${status}.`)
  }

  // Compare-and-set on the old status so two admins cannot race each other.
  const { data: updated, error } = await db
    .from("orders")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("reference", reference)
    .eq("status", from)
    .select("*")
    .maybeSingle()
  if (error) {
    console.error("[order-status] update:", error.message)
    return fail(500, "Update failed.")
  }
  if (!updated) return fail(409, "The order changed while you were editing it. Reload and try again.")

  if (status !== "shipped" && status !== "fulfilled") return { ok: true }
  const order = rowToOrder(updated)
  const to = order.customer.email
  if (!to) return { ok: true }
  const d = order.shippingAddress.delivery
  // No email for an order the owner recorded as collected in person: the customer already has it.
  const plan = statusEmailPlan(status, d)
  if (!plan) return { ok: true }
  const items = order.items.map(i => ({ name: i.name, quantity: i.quantity, price: i.price, image: i.image }))
  if (plan.email === "shipped") {
    await sendOrderShipped({
      to,
      name: order.customer.name,
      reference,
      items,
      waybill: d?.waybill,
      pickupTerminal: d?.provider === "gig" && d.mode !== "home" ? d.serviceCentreName : undefined,
      readyToCollect: plan.collect,
    })
  } else {
    await sendOrderFulfilled({ to, name: order.customer.name, reference, items, collected: plan.collect })
  }
  return { ok: true, emailed: true }
}
