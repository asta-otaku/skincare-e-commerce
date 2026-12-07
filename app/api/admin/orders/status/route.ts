import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { ALL_STATUSES, changeOrderStatus } from "@/lib/order-status-change"
import type { OrderStatus } from "@/lib/orders"
import { errorResponse, jsonError, readJsonObject, stringField } from "@/lib/api-guard"

/** A bulk request can take ~30s (one email at a time). */
export const maxDuration = 60

/** Bulk updates are processed one by one; keep each request well inside the function time limit. */
const BULK_MAX = 25
/** Resend allows about 2 emails a second; space out bulk shipped/fulfilled emails. */
const EMAIL_GAP_MS = 600

/**
 * POST { reference, status }            one order (unchanged response shape)
 * POST { references: string[], status } bulk, up to BULK_MAX; per-order results
 * Admins and sub admins (sub admins only within their order window).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request)
    if (auth instanceof Response) return auth

    const body = await readJsonObject(request, 8_000)
    const status = body.status as OrderStatus
    if (!ALL_STATUSES.includes(status)) return jsonError("Invalid status.", 400)

    if (Array.isArray(body.references)) {
      const references = [...new Set(body.references.filter((r): r is string => typeof r === "string" && r.length > 0 && r.length <= 80))]
      if (references.length === 0) return jsonError("No orders selected.", 400)
      if (references.length > BULK_MAX) return jsonError(`Select at most ${BULK_MAX} orders at a time.`, 400)
      const results: { reference: string; ok: boolean; message?: string }[] = []
      for (const reference of references) {
        const r = await changeOrderStatus(auth.db, auth.role, reference, status)
        results.push(r.ok ? { reference, ok: true } : { reference, ok: false, message: r.message })
        if (r.ok && r.emailed) await new Promise(res => setTimeout(res, EMAIL_GAP_MS))
      }
      return NextResponse.json({ ok: true, results })
    }

    const reference = stringField(body, "reference", 80, "Reference")
    if (!reference) return jsonError("Invalid reference or status.", 400)
    const r = await changeOrderStatus(auth.db, auth.role, reference, status)
    if (!r.ok) return jsonError(r.message, r.status)
    return NextResponse.json(r.unchanged ? { ok: true, unchanged: true } : { ok: true })
  } catch (err) {
    return errorResponse("admin/orders/status", err, "Update failed.")
  }
}
