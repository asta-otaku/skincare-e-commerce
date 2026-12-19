/**
 * Server-side steps shared by the owner's "New order" (/api/admin/orders/create) and "Mark as paid
 * outside the website" (/api/admin/orders/mark-paid). Server only: uses the service role.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { fulfillPaidOrder } from "@/lib/supabase/orders"

export type SettleResult = { ok: true; message?: string } | { ok: false; message: string }

/**
 * One transaction: stock, paid, processing, points (the same RPC as Paystack). The reply can be
 * lost after the database committed, so an error is only a failure if the order is still unpaid.
 */
export async function settlePaid(db: SupabaseClient, reference: string): Promise<SettleResult> {
  const result = await fulfillPaidOrder(db, reference)
  if (result.ok) return { ok: true, message: result.message }
  const { data } = await db.from("orders").select("payment_status").eq("reference", reference).maybeSingle()
  if (data?.payment_status === "paid") return { ok: true }
  return { ok: false, message: result.message ?? "" }
}

/** The account with this email (any capitalisation), or null. */
export async function findCustomerIdByEmail(db: SupabaseClient, email: string): Promise<string | null> {
  const clean = email.trim()
  if (!clean) return null
  const { data } = await db
    .from("profiles")
    .select("id")
    .ilike("email", clean.replace(/[\\%_]/g, "\\$&"))
    .limit(1)
  return data?.[0]?.id ?? null
}

/** Remove the items that were just paid for from a customer's saved cart. Anything else stays. */
export async function removePaidItemsFromCart(
  db: SupabaseClient,
  userId: string,
  productIds: string[],
): Promise<void> {
  const ids = [...new Set(productIds.filter(Boolean))]
  if (!ids.length) return
  const { error } = await db.from("cart_items").delete().eq("user_id", userId).in("product_id", ids)
  if (error) console.error("[offline-order] cart cleanup:", error.message)
}
