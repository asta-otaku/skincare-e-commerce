import { after, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  paystackAmountMatches,
  verifyPaystackSignature,
  verifyTransaction,
} from "@/lib/paystack"
import { fulfillPaidOrder } from "@/lib/supabase/orders"
import { sendOrderConfirmationIfNew } from "@/lib/email/order"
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
      .select("id, reference, total, payment_status, offline_payment")
      .eq("reference", reference)
      .maybeSingle()

    if (orderError || !order) {
      console.error("[webhook] order lookup:", orderError?.message ?? "not found", reference)
      return NextResponse.json({ received: true })
    }

    if (order.payment_status === "paid") {
      // The owner marked it paid outside the website and the customer paid online too: tell her once.
      const offline = order.offline_payment as Record<string, unknown> | null
      if (offline && typeof offline === "object" && !offline.doublePaidNotifiedAt) {
        try {
          await notifyPaidTwice(db, { id: String(order.id), reference: String(order.reference), offline }, reference)
        } catch (err) {
          console.error("[webhook] paid twice:", err)
          return NextResponse.json({ error: "Verify failed" }, { status: 500 })
        }
      }
      return NextResponse.json({ received: true })
    }

    try {
      // Never trust the event body for money: re-read the transaction from Paystack.
      const tx = await verifyTransaction(reference)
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
    } else {
      after(() => sendOrderConfirmationIfNew(reference, result.message))
      after(() => revalidateStockForOrder(db, reference))
    }
  }

  return NextResponse.json({ received: true })
}

/**
 * Verifies the Paystack payment, then claims the one notice for this order with a compare and set on
 * `doublePaidNotifiedAt`: only the request that updates the row sends the email. The order is not changed.
 */
async function notifyPaidTwice(
  db: NonNullable<ReturnType<typeof createAdminClient>>,
  order: { id: string; reference: string; offline: Record<string, unknown> },
  paystackReference: string,
) {
  const tx = await verifyTransaction(paystackReference)
  if (tx.status !== "success") return

  // Guards the write to the record this request read, so a record taken back meanwhile is not restored.
  const markerKey = typeof order.offline.recordedAt === "string" ? "recordedAt" : "receivedAt"
  const { data: claimed, error } = await db
    .from("orders")
    .update({ offline_payment: { ...order.offline, doublePaidNotifiedAt: new Date().toISOString() } })
    .eq("id", order.id)
    .eq("payment_status", "paid")
    .filter(`offline_payment->>${markerKey}`, "eq", String(order.offline[markerKey] ?? ""))
    .is("offline_payment->>doublePaidNotifiedAt", null)
    .select("id")
  if (error) {
    console.error("[webhook] paid twice flag:", error.message)
    return
  }
  if (!claimed?.length) return
  after(() =>
    sendDoublePaymentNotify({
      reference: order.reference,
      amountNgn: tx.amount / 100,
      paymentReference: paystackReference,
    }),
  )
}
