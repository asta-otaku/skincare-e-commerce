/**
 * Server-side steps shared by the owner's "New order" (/api/admin/orders/create) and "Mark as paid
 * outside the website" (/api/admin/orders/mark-paid). Server only: uses the service role.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { fulfillPaidOrder } from "@/lib/supabase/orders"
import { emailLikePattern } from "@/lib/offline-order"

/**
 * `recovered`: the call reported an error but the order is paid, so who paid it is not known.
 * `unknown`: the call failed and the order could not be read again, so whether it is paid is not known.
 */
export type SettleResult =
  | { ok: true; message?: string; recovered?: boolean }
  | { ok: false; message: string; unknown?: boolean }

/**
 * One transaction: stock, paid, processing, points (the same RPC as Paystack). The reply can be
 * lost after the database committed, so an error is only a failure if the order is still unpaid.
 */
export async function settlePaid(db: SupabaseClient, reference: string): Promise<SettleResult> {
  const result = await fulfillPaidOrder(db, reference)
  if (result.ok) return { ok: true, message: result.message }
  const { data, error } = await db.from("orders").select("payment_status").eq("reference", reference).maybeSingle()
  if (error) {
    console.error("[offline-order] settle re-read:", error.message)
    return { ok: false, message: result.message ?? "", unknown: true }
  }
  if (data?.payment_status === "paid") return { ok: true, recovered: true }
  return { ok: false, message: result.message ?? "" }
}

/**
 * Marks the owner's payment record as settled: written once the order is paid, and the only thing that
 * makes a record on a checkout order count (see hasTrustedOfflineRecord). Guarded on the record's own
 * time stamp, so another request's record is never changed. Tries twice; false when it was not written.
 */
export async function writeSettledAt(
  db: SupabaseClient,
  id: string,
  record: Record<string, unknown>,
  markerKey: "recordedAt" | "receivedAt",
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await db
      .from("orders")
      .update({ offline_payment: { ...record, settledAt: new Date().toISOString() } })
      .eq("id", id)
      .filter(`offline_payment->>${markerKey}`, "eq", String(record[markerKey]))
      .select("id")
    if (!error) return Boolean(data?.length)
    console.error("[offline-order] settledAt:", error.message)
  }
  return false
}

/** The account with this email (any capitalisation), or null. */
export async function findCustomerIdByEmail(db: SupabaseClient, email: string): Promise<string | null> {
  const pattern = emailLikePattern(email)
  if (!pattern) return null
  const { data } = await db.from("profiles").select("id").ilike("email", pattern).limit(1)
  return data?.[0]?.id ?? null
}

/**
 * Take the quantities just paid for off a customer's saved cart: a line is reduced by the quantity
 * paid and deleted only when nothing is left. Anything else stays. A line the customer changed in
 * the meantime is left as it is.
 */
export async function removePaidItemsFromCart(
  db: SupabaseClient,
  userId: string,
  paid: { productId: string; quantity: number }[],
): Promise<void> {
  const paidQty = new Map<string, number>()
  for (const { productId, quantity } of paid) {
    if (!productId) continue
    paidQty.set(productId, (paidQty.get(productId) ?? 0) + Math.max(0, Math.floor(Number(quantity) || 0)))
  }
  if (!paidQty.size) return

  const { data: rows, error } = await db
    .from("cart_items")
    .select("product_id, quantity")
    .eq("user_id", userId)
    .in("product_id", [...paidQty.keys()])
  if (error) {
    console.error("[offline-order] cart read:", error.message)
    return
  }

  for (const row of rows ?? []) {
    const productId = String(row.product_id)
    const inCart = Number(row.quantity)
    const left = inCart - (paidQty.get(productId) ?? 0)
    const line = db.from("cart_items")
    const { error: writeError } =
      left > 0
        ? await line.update({ quantity: left }).eq("user_id", userId).eq("product_id", productId).eq("quantity", inCart)
        : await line.delete().eq("user_id", userId).eq("product_id", productId).eq("quantity", inCart)
    if (writeError) console.error("[offline-order] cart cleanup:", writeError.message)
  }
}
