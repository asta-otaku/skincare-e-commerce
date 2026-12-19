import { after, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireStoreRole } from "@/lib/admin-request"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  ValidationError,
  errorResponse,
  jsonError,
  readJsonObject,
  stringField,
} from "@/lib/api-guard"
import { sendOrderConfirmationIfNew } from "@/lib/email/order"
import { revalidateStockForOrder } from "@/lib/stock-revalidate"
import { loadPricingRows, priceOrderLines } from "@/lib/order-pricing"
import {
  OFFLINE_ORDER_MESSAGES as M,
  OFFLINE_PAYMENT_METHODS,
  UNSETTLED_RECORD_WAIT_MS,
  canMarkPaid,
  checkAmountReceived,
  type OfflinePaymentMethod,
} from "@/lib/offline-order"
import { removePaidItemsFromCart, settlePaid, writeSettledAt } from "@/lib/offline-order-server"
import { isPaystackConfigured, verifyTransaction } from "@/lib/paystack"

const MAX_NGN = 100_000_000
/** A stamp this old on a still unpaid order is left over from a request that did not finish. */
const STALE_STAMP_MS = UNSETTLED_RECORD_WAIT_MS

type Body = {
  reference: string
  payment: { method: OfflinePaymentMethod; amountNgn: number; reference: string; note: string }
  sendEmail: boolean
}

function parseBody(raw: Record<string, unknown>): Body {
  const reference = stringField(raw, "reference", 120, "Order reference")
  if (!reference) throw new ValidationError("Order reference is missing.")

  const p = raw.payment
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    throw new ValidationError("Payment details are missing.")
  }
  const pay = p as Record<string, unknown>
  const method = OFFLINE_PAYMENT_METHODS.find(m => m === pay.method)
  if (!method) throw new ValidationError(M.noMethod)
  const amountNgn = Number(pay.amountNgn)
  if (!Number.isInteger(amountNgn) || amountNgn < 0 || amountNgn > MAX_NGN) {
    throw new ValidationError("Amount received must be a whole number of naira.")
  }
  return {
    reference,
    payment: {
      method,
      amountNgn,
      reference: stringField(pay, "reference", 120, "Payment reference"),
      note: stringField(pay, "note", 500, "Note"),
    },
    sendEmail: raw.sendEmail === true,
  }
}

const COLUMNS =
  "id, reference, total, status, payment_status, payment_method, user_id, guest_email, items, offline_payment"

async function readOrder(db: SupabaseClient, reference: string) {
  const { data, error } = await db.from("orders").select(COLUMNS).eq("reference", reference).maybeSingle()
  if (error) console.error("[admin-orders-mark-paid] read:", error.message)
  return data
}

const alreadyPaid = (reference: string) => NextResponse.json({ reference, alreadyPaid: true })

/** Whether Paystack holds a successful payment for this order: "unknown" when it can't be asked. */
async function paidOnline(reference: string): Promise<"yes" | "no" | "unknown"> {
  if (!isPaystackConfigured()) return "no"
  try {
    const tx = await verifyTransaction(reference)
    return tx.status === "success" ? "yes" : "no"
  } catch (err) {
    console.error("[admin-orders-mark-paid] paystack check:", err)
    return "unknown"
  }
}

/**
 * Takes back this request's own stamp: only the row whose `recordedAt` is ours, so another
 * request's record is never touched. `allowPaid` is for an order that Paystack paid meanwhile.
 */
async function undoStamp(
  db: SupabaseClient,
  id: string,
  recordedAt: string,
  originalMethod: string | null,
  allowPaid: boolean,
): Promise<boolean> {
  let q = db
    .from("orders")
    .update({ offline_payment: null, payment_method: originalMethod, created_by: null })
    .eq("id", id)
    .filter("offline_payment->>recordedAt", "eq", recordedAt)
  if (!allowPaid) q = q.neq("payment_status", "paid")
  const { data, error } = await q.select("id")
  if (error) console.error("[admin-orders-mark-paid] could not undo:", id, error.message)
  return Boolean(data?.length)
}

export async function POST(request: Request) {
  try {
    const guard = await requireStoreRole(request, { fullAdminOnly: true })
    if (guard instanceof Response) return guard

    const body = parseBody(await readJsonObject(request, 16_000))

    const db = createAdminClient()
    if (!db) {
      console.error("[admin-orders-mark-paid] SUPABASE_SERVICE_ROLE_KEY is not configured")
      return jsonError("Service unavailable.", 503)
    }

    const order = await readOrder(db, body.reference)
    if (!order) return jsonError("Order not found.", 404)
    const id = String(order.id)
    const reference = String(order.reference)

    if (order.payment_status === "paid") return alreadyPaid(reference)
    if (!canMarkPaid({ status: String(order.status), paymentStatus: String(order.payment_status) })) {
      return jsonError(M.cannotMarkPaid, 409)
    }

    const mismatch = checkAmountReceived(Number(order.total), body.payment.amountNgn)
    if (mismatch) return jsonError(mismatch, 400)

    // Compare and set: only one request can stamp a pending order that is unpaid and unstamped,
    // or whose stamp was left behind by a request that did not finish.
    const recordedAt = new Date().toISOString()
    const staleBefore = new Date(Date.now() - STALE_STAMP_MS).toISOString()
    const left = order.offline_payment as Record<string, unknown> | null
    const originalMethod: string | null =
      left && typeof left.previousMethod === "string" ? left.previousMethod : (order.payment_method ?? null)
    const record = {
      method: body.payment.method,
      amountNgn: body.payment.amountNgn,
      reference: body.payment.reference,
      receivedAt: recordedAt,
      recordedAt,
      previousMethod: originalMethod,
    }
    const { data: stamped, error: stampError } = await db
      .from("orders")
      .update({
        offline_payment: record,
        payment_method: body.payment.method,
        created_by: guard.userId,
      })
      .eq("id", id)
      .eq("status", "pending")
      .eq("payment_status", order.payment_status)
      .or(`offline_payment.is.null,offline_payment->>recordedAt.lt.${staleBefore}`)
      .select("id")
    if (stampError) {
      console.error("[admin-orders-mark-paid] stamp:", stampError.message)
      return jsonError(M.saveFailed, 500)
    }
    if (!stamped?.length) {
      const now = await readOrder(db, reference)
      if (now?.payment_status === "paid") return alreadyPaid(reference)
      return jsonError(M.orderChanged, 409)
    }

    const settled = await settlePaid(db, reference)
    // Paid although the call failed and the order was paid by someone else meanwhile: who paid is not known.
    let recoveredLate = false

    if (!settled.ok) {
      console.error("[admin-orders-mark-paid] fulfil:", settled.message)
      // Whether it is paid is not known: keep the record, so a payment is never recorded twice or lost.
      if (settled.unknown) return jsonError(M.paymentNotConfirmed, 500)
      const undone = await undoStamp(db, id, recordedAt, originalMethod, false)
      if (!undone) {
        const now = await readOrder(db, reference)
        recoveredLate = now?.payment_status === "paid"
      }
      if (!recoveredLate) {
        if (/insufficient stock/i.test(settled.message)) {
          // Say which product, in checkout's words.
          const items = Array.isArray(order.items) ? (order.items as Record<string, unknown>[]) : []
          const { productsById, dealsById } = await loadPricingRows(
            db,
            items.map(i => ({ productId: String(i.productId ?? "") })),
          )
          const { problems } = priceOrderLines(
            items.map(i => ({
              productId: String(i.productId ?? ""),
              name: String(i.name ?? ""),
              category: String(i.category ?? ""),
              quantity: Number(i.quantity) || 1,
            })),
            productsById,
            dealsById,
          )
          if (problems.length) {
            return jsonError(problems.join(". ") + ".", 409, { stockIssues: problems })
          }
          return jsonError(M.saveFailed, 409)
        }
        return jsonError(M.saveFailed, 500)
      }
    }

    const message = settled.ok ? settled.message : undefined
    // "Already paid": this request's call did not pay it, so the online payment stands.
    // Recovered (the call failed, yet the order is paid): ask Paystack who paid.
    const online =
      message === "Already paid"
        ? "yes"
        : recoveredLate || (settled.ok && settled.recovered)
          ? await paidOnline(reference)
          : "no"
    if (online === "yes") {
      await undoStamp(db, id, recordedAt, originalMethod, true)
      return jsonError(M.paidOnlineAtSameTime, 409)
    }

    const settledRecorded = await writeSettledAt(db, id, record, "recordedAt")
    if (!settledRecorded) console.error("[admin-orders-mark-paid] settledAt not written:", reference)

    // The note is written only now, so a failed or undone attempt never writes or deletes one.
    let noteSaved = true
    if (body.payment.note) {
      const { error: noteError } = await db.from("order_admin_notes").upsert(
        {
          order_id: id,
          note: body.payment.note,
          created_by: guard.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "order_id" },
      )
      if (noteError) {
        console.error("[admin-orders-mark-paid] note:", noteError.message)
        noteSaved = false
      }
    }

    // Only the account on the order: an account is never looked up from the email.
    if (order.user_id) {
      try {
        const items = Array.isArray(order.items) ? (order.items as { productId?: unknown; quantity?: unknown }[]) : []
        await removePaidItemsFromCart(
          db,
          String(order.user_id),
          items.map(i => ({ productId: String(i.productId ?? ""), quantity: Number(i.quantity) || 0 })),
        )
      } catch (err) {
        console.error("[admin-orders-mark-paid] cart cleanup:", err)
      }
    }

    if (body.sendEmail) after(() => sendOrderConfirmationIfNew(reference, message))
    after(() => revalidateStockForOrder(db, reference))

    return NextResponse.json({
      reference,
      alreadyPaid: false,
      noteSaved,
      settledRecorded,
      hasAccount: Boolean(order.user_id),
      checkPaystack: online === "unknown",
    })
  } catch (err) {
    return errorResponse("admin-orders-mark-paid", err, M.saveFailed)
  }
}
