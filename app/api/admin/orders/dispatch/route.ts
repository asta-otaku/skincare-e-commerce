import { requireStoreRole } from "@/lib/admin-request"
import { dispatchCsv } from "@/lib/dispatch"
import { rowToOrder } from "@/lib/supabase/orders"
import { errorResponse, jsonError } from "@/lib/api-guard"
import type { OrderStatus } from "@/lib/orders"

const STATUSES: OrderStatus[] = ["pending", "processing", "shipped", "fulfilled", "cancelled", "refunded"]
const MAX_ROWS = 2000

/**
 * Dispatch sheet (CSV) of PAID orders, grouped for dispatch (lib/dispatch.ts).
 *   ?status=processing (default; "all" = every status)  ?months=1..12 (default 3)
 * Store owner only: it contains every customer's contact details.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true })
    if (auth instanceof Response) return auth

    const sp = new URL(request.url).searchParams
    const status = sp.get("status") ?? "processing"
    if (status !== "all" && !STATUSES.includes(status as OrderStatus)) {
      return jsonError("Unknown status.", 400)
    }
    const months = Math.min(12, Math.max(1, Math.floor(Number(sp.get("months"))) || 3))
    const since = new Date()
    since.setMonth(since.getMonth() - months)

    let query = auth.db
      .from("orders")
      .select("*")
      .eq("payment_status", "paid")
      .gte("created_at", since.toISOString())
      .order("created_at", { ascending: true })
      .limit(MAX_ROWS)
    if (status !== "all") query = query.eq("status", status)

    const { data, error } = await query
    if (error) {
      console.error("[admin/orders/dispatch]", error.message)
      return jsonError("Could not load orders.", 500)
    }

    const csv = dispatchCsv((data ?? []).map(rowToOrder))
    const day = new Date().toISOString().slice(0, 10)
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="dispatch-${status}-${day}.csv"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (err) {
    return errorResponse("admin/orders/dispatch", err, "Could not build the dispatch sheet.")
  }
}
