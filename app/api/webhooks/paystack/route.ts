import { after, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  paystackAmountMatches,
  verifyPaystackSignature,
  verifyTransaction,
  type PaystackTransaction,
} from "@/lib/paystack"
import { fulfillPaidOrder } from "@/lib/supabase/orders"
import { sendOrderConfirmationIfNew } from "@/lib/email/order"
import { hasTrustedOfflineRecord } from "@/lib/offline-order"
import { revalidateStockForOrder } from "@/lib/stock-revalidate"
import { confirmDeliveryFeePayment, isFeePaymentReference } from "@/lib/delivery-fee"
import { sendDeliveryFeePaidNotify, sendDoublePaymentNotify } from "@/lib/email/send"

/** Paystack event bodies are small; refuse anything absurd before hashing it. */
const MAX_WEBHOOK_BYTES = 256_000

export async function POST(request: Request) {
  const rawBody = await request.text()
  if (rawBody.length > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 })
  }
  const signature = request.headers.get("x-paystack-signature")

  const valid = await verifyPaystackSignature(rawBody, signature)
  if (!valid) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  let event: {
    event?: string
    data?: { reference?: string; status?: string; amount?: number }
  }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  if (event.event === "charge.success" && typeof event.data?.reference === "string") {
    const reference = event.data.reference
    const db = createAdminClient()
    if (!db) {
      console.error("[webhook] service role not configured")
      return NextResponse.json({ error: "Server misconfigured" }, { status: 500 })
    }

    // Delivery fee paid through a link after the order (lib/delivery-fee.ts), not an order payment.
    if (isFeePaymentReference(reference)) {
      try {
        const result = await confirmDeliveryFeePayment(db, reference)
        if (result.ok && !result.already) {
          after(() =>
            sendDeliveryFeePaidNotify({
              reference: result.orderReference,
              amountNgn: result.amountNgn,
              paymentReference: reference,
            }),
          )
        } else if (!result.ok) {
          console.error(`[webhook] delivery fee ref=${reference}: ${result.reason}`)
        }
      } catch (err) {
        console.error("[webhook] delivery fee verify:", err)
        return NextResponse.json({ error: "Verify failed" }, { status: 500 })
      }
      return NextResponse.json({ received: true })
    }

    const { data: order, error: orderError } = await db
      .from("orders")
      .select("id, reference, total, payment_status, offline_payment, source")
      .eq("reference", reference)
      .maybeSingle()

    if (orderError) {
      // A database error is not "no such order": answer with an error so Paystack retries.
      console.error("[webhook] order lookup:", orderError.message, reference)
      return NextResponse.json({ error: "Lookup failed" }, { status: 500 })
    }
    if (!order) {
      console.error("[webhook] order lookup: not found", reference)
      return NextResponse.json({ received: true })
    }

    if (order.payment_status === "paid") {
      // The owner marked it paid outside the website and the customer paid online too: tell the owner once.
      const notified = await notifyPaidTwice(db, order, reference)
      if (!notified) return NextResponse.json({ error: "Notify failed" }, { status: 500 })
      return NextResponse.json({ received: true })
    }

    let tx: PaystackTransaction
    try {
      // Never trust the event body for money: re-read the transaction from Paystack.
      tx = await verifyTransaction(reference)
      if (tx.status !== "success") {
        console.error(`[webhook] tx not success ref=${reference} status=${tx.status}`)
        return NextResponse.json({ received: true })
      }
      if (!paystackAmountMatches(tx, Number(order.total))) {
        console.error(
          `[webhook] amount/currency mismatch ref=${reference} paystack=${tx.amount} ${tx.currency ?? "?"}`,
        )
        return NextResponse.json({ received: true })
      }
    } catch (err) {
      console.error("[webhook] verifyTransaction:", err)
      return NextResponse.json({ error: "Verify failed" }, { status: 500 })
    }

    const result = await fulfillPaidOrder(db, reference)
    if (!result.ok) {
      console.error("[webhook] fulfill:", result.message)
      // The call failed: answer with an error so Paystack retries. A refusal the RPC returned is final.
      if (result.transient) return NextResponse.json({ error: "Fulfil failed" }, { status: 500 })
    } else {
      after(() => sendOrderConfirmationIfNew(reference, result.message))
      after(() => revalidateStockForOrder(db, reference))
      if (result.message === "Already paid") {
        // This call did not pay it, so someone else did: read the order again, whatever the first read said.
        // When this call paid it, a stamp on the order is an owner request still running; it undoes itself.
        const { data: now, error: nowError } = await db
          .from("orders")
          .select("id, reference, offline_payment, source")
          .eq("reference", reference)
          .maybeSingle()
        if (nowError) {
          console.error("[webhook] re-read:", nowError.message, reference)
          return NextResponse.json({ error: "Lookup failed" }, { status: 500 })
        }
        if (now) {
          const notified = await notifyPaidTwice(db, now, reference, tx)
          if (!notified) return NextResponse.json({ error: "Notify failed" }, { status: 500 })
        }
      }
    }
  }

  return NextResponse.json({ received: true })
}

/**
 * When a paid order carries the owner's payment record and has no notice yet, verifies the Paystack
 * payment and claims the one notice with a compare and set on `doublePaidNotifiedAt`: only the request
 * that updates the row sends the email, inside this request. If sending fails the flag is cleared and
 * this returns false, so the webhook answers with an error and Paystack retries. The order is not changed.
 */
/** How long an unsettled owner record is treated as a request still running (matches the mark-paid takeover). */
const UNSETTLED_RECORD_WAIT_MS = 5 * 60 * 1000

async function notifyPaidTwice(
  db: NonNullable<ReturnType<typeof createAdminClient>>,
  order: { id: unknown; reference: unknown; offline_payment: unknown; source?: unknown },
  paystackReference: string,
  verified?: PaystackTransaction,
): Promise<boolean> {
  const offline = order.offline_payment as Record<string, unknown> | null
  if (!offline || typeof offline !== "object" || offline.doublePaidNotifiedAt) return true
  // A record counts once settled (or the owner created the order), not while its request runs.
  if (!hasTrustedOfflineRecord(order.source, offline)) {
    // A fresh unsettled record may belong to a request that is about to settle it: ask Paystack to retry.
    const recordedAt = typeof offline.recordedAt === "string" ? Date.parse(offline.recordedAt) : NaN
    return !(Number.isFinite(recordedAt) && Date.now() - recordedAt < UNSETTLED_RECORD_WAIT_MS)
  }

  try {
    const tx = verified ?? (await verifyTransaction(paystackReference))
    if (tx.status !== "success") return true

    // Guards the write to the record this request read, so a record taken back meanwhile is not restored.
    const markerKey = typeof offline.recordedAt === "string" ? "recordedAt" : "receivedAt"
    const notifiedAt = new Date().toISOString()
    const { data: claimed, error } = await db
      .from("orders")
      .update({ offline_payment: { ...offline, doublePaidNotifiedAt: notifiedAt } })
      .eq("id", String(order.id))
      .eq("payment_status", "paid")
      .filter(`offline_payment->>${markerKey}`, "eq", String(offline[markerKey] ?? ""))
      .is("offline_payment->>doublePaidNotifiedAt", null)
      .select("id")
    if (error) {
      console.error("[webhook] paid twice flag:", error.message)
      return false
    }
    if (!claimed?.length) return true

    let sent = false
    try {
      const result = await sendDoublePaymentNotify({
        reference: String(order.reference),
        amountNgn: tx.amount / 100,
        paymentReference: paystackReference,
      })
      sent = result.ok
    } catch (err) {
      console.error("[webhook] paid twice email:", err)
    }
    if (!sent) {
      const { error: clearError } = await db
        .from("orders")
        .update({ offline_payment: offline })
        .eq("id", String(order.id))
        .filter("offline_payment->>doublePaidNotifiedAt", "eq", notifiedAt)
      if (clearError) console.error("[webhook] paid twice flag not cleared:", clearError.message)
      return false
    }
    return true
  } catch (err) {
    console.error("[webhook] paid twice:", err)
    return false
  }
}
