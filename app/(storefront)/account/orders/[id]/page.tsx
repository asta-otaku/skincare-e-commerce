"use client"

import { use, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Package } from "lucide-react"
import { getOrderByReference } from "@/lib/supabase/orders"
import type { Order } from "@/lib/orders"
import { formatPrice } from "@/lib/products"
import { ORDER_STATUS_META } from "@/lib/orders"
import { cn } from "@/lib/utils"
import { useCart } from "@/components/cart-provider"
import { OrderItemThumb } from "@/components/order-item-thumb"
import { DELIVERY_LINE_LABEL } from "@/lib/storefront-copy"
import {
  OFFLINE_DELIVERY_METHODS,
  OFFLINE_DELIVERY_PROVIDER,
  OFFLINE_ORDER_MESSAGES,
} from "@/lib/offline-order"
import { COLLECT_DELIVERY, DIRECT_PAYMENT_METHOD, PRIVATE_CODE_MESSAGES } from "@/lib/private-codes"

export default function AccountOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { clearCart } = useCart()
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [confirmMsg, setConfirmMsg] = useState<string | null>(null)

  async function load() {
    const o = await getOrderByReference(id)
    setOrder(o)
    setLoading(false)
  }

  useEffect(() => {
    getOrderByReference(id).then(o => {
      setOrder(o)
      setLoading(false)
    })
  }, [id])

  async function confirmPayment() {
    if (!order) return
    setConfirming(true)
    setConfirmMsg(null)
    try {
      const res = await fetch("/api/orders/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: order.reference }),
      })
      const data = await res.json()
      if (res.ok && data.ok) {
        clearCart()
        setConfirmMsg("Payment confirmed.")
        await load()
      } else {
        setConfirmMsg(data.error ?? data.message ?? "Could not confirm payment.")
      }
    } catch {
      setConfirmMsg("Network error while confirming payment.")
    } finally {
      setConfirming(false)
    }
  }

  if (loading) {
    return <div className="h-48 bg-muted/30 animate-pulse" />
  }

  if (!order) {
    return (
      <div className="py-16 text-center space-y-3">
        <Package className="size-10 mx-auto text-muted-foreground" />
        <p className="font-serif text-xl font-medium">Order not found</p>
        <Link href="/account/orders" className="text-xs uppercase tracking-[0.15em] text-gold hover:underline">
          Back to orders
        </Link>
      </div>
    )
  }

  const status = ORDER_STATUS_META[order.status]
  const unpaid = order.paymentStatus === "pending"
  // Paid to HAYDA SKINCo. directly: Paystack has no payment to confirm; the owner records it.
  const direct = order.paymentMethod === DIRECT_PAYMENT_METHOD
  const delivery = order.shippingAddress.delivery
  const offlineMethod =
    delivery?.provider === OFFLINE_DELIVERY_PROVIDER
      ? OFFLINE_DELIVERY_METHODS.find(m => m.value === delivery.method)
      : undefined

  return (
    <div className="space-y-6">
      <Link
        href="/account/orders"
        className="inline-flex items-center gap-1.5 text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> All orders
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl font-medium font-mono">{order.id}</h2>
          <p className="mt-1 text-sm font-light text-muted-foreground">
            Placed {new Date(order.createdAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
          </p>
          <p className="mt-1 text-xs font-light uppercase tracking-[0.12em] text-muted-foreground">
            Payment: {order.paymentStatus}
          </p>
        </div>
        <span className={cn("border px-3 py-1 text-[11px] font-medium uppercase tracking-[0.12em]", status.border, status.bg, status.color)}>
          {status.label}
        </span>
      </div>

      {unpaid && direct && order.status === "pending" && (
        <div role="status" className="border border-border bg-secondary p-4">
          <p className="text-sm font-light text-muted-foreground">{PRIVATE_CODE_MESSAGES.waitingForPayment}</p>
        </div>
      )}

      {unpaid && !direct && (
        <div className="border border-border bg-secondary p-4 space-y-3">
          <p className="text-sm font-light text-muted-foreground">
            If Paystack already charged you, confirm the payment here to update this order and clear your cart.
          </p>
          <button
            type="button"
            onClick={confirmPayment}
            disabled={confirming}
            className="bg-foreground px-6 py-2.5 text-xs font-medium uppercase tracking-[0.15em] text-background disabled:opacity-50"
          >
            {confirming ? "Confirming…" : "I’ve paid — confirm order"}
          </button>
          {confirmMsg && (
            <p className="text-xs font-light text-muted-foreground">{confirmMsg}</p>
          )}
        </div>
      )}

      <div className="border border-border divide-y divide-border">
        {order.items.map(item => (
          <div key={item.productId + item.name} className="flex items-center gap-4 p-4">
            <OrderItemThumb
              productId={item.productId}
              image={item.image}
              name={item.name}
              size="xl"
              sizes="64px"
            />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{item.name}</p>
              <p className="text-xs font-light text-muted-foreground">
                {item.productId.startsWith("deal__") ? "Bundle Deal" : item.category}
                {" · "}Qty {item.quantity}
              </p>
            </div>
            <p className="text-sm font-medium">{formatPrice(item.price * item.quantity)}</p>
          </div>
        ))}
      </div>

      {order.shippingAddress.delivery?.provider === "gig" && order.shippingAddress.delivery.mode === "home" && (
        <div className="border border-border p-5 max-w-sm ml-auto">
          <p className="text-xs font-light text-muted-foreground">
            Home delivery with GIG Logistics. We’ll share your waybill once the parcel is booked.
          </p>
        </div>
      )}

      {order.shippingAddress.delivery?.provider === "gig" && order.shippingAddress.delivery.fallback && (
        <div className="border border-border p-5 max-w-sm ml-auto">
          <p className="text-xs font-light text-muted-foreground">
            Delivery with GIG Logistics. We’ll confirm your nearest GIG terminal and share your waybill once
            the parcel is booked.
          </p>
        </div>
      )}

      {order.shippingAddress.delivery?.provider === "rider" && (
        <div className="border border-border p-5 space-y-1 max-w-sm ml-auto">
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {order.shippingAddress.delivery.label ?? "Ibadan delivery"}
          </p>
          <p className="text-xs font-light text-muted-foreground">
            {order.shippingAddress.delivery.eta
              ? `Delivered by our rider within Ibadan: ${order.shippingAddress.delivery.eta.toLowerCase()}.`
              : "Delivered by our rider within Ibadan. We’ll share the dispatch details with you."}
          </p>
        </div>
      )}

      {order.shippingAddress.delivery?.provider === "gig" &&
        !order.shippingAddress.delivery.fallback &&
        order.shippingAddress.delivery.mode !== "home" && (
        <div className="border border-border p-5 space-y-1 max-w-sm ml-auto">
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">GIG pickup terminal</p>
          <p className="text-sm font-medium">{order.shippingAddress.delivery.serviceCentreName}</p>
          {order.shippingAddress.delivery.address && (
            <p className="text-xs font-light text-muted-foreground">{order.shippingAddress.delivery.address}</p>
          )}
          {order.shippingAddress.delivery.waybill ? (
            <p className="pt-1 text-xs font-light text-muted-foreground">
              Waybill: <span className="font-mono text-foreground">{order.shippingAddress.delivery.waybill}</span>
              {" "}— track it on the GIG Logistics website.
            </p>
          ) : (
            <p className="pt-1 text-xs font-light text-muted-foreground">
              We’ll share your waybill once the parcel is booked with GIG.
            </p>
          )}
        </div>
      )}

      {order.shippingAddress.delivery?.provider === "flat" && (
        <div className="border border-border p-5 max-w-sm ml-auto">
          <p className="text-xs font-light text-muted-foreground">
            Home delivery within Ibadan. We’ll be in touch with the delivery details.
          </p>
        </div>
      )}

      {order.shippingAddress.delivery?.provider === COLLECT_DELIVERY.provider && (
        <div className="border border-border p-5 space-y-1 max-w-sm ml-auto">
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {PRIVATE_CODE_MESSAGES.collectTitle}
          </p>
          <p className="text-xs font-light text-muted-foreground">{PRIVATE_CODE_MESSAGES.emailCollect}</p>
        </div>
      )}

      {offlineMethod && (
        <div className="border border-border p-5 space-y-1 max-w-sm ml-auto">
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{offlineMethod.label}</p>
          <p className="text-xs font-light text-muted-foreground">
            {offlineMethod.value === "pickup"
              ? OFFLINE_ORDER_MESSAGES.emailCollected
              : OFFLINE_ORDER_MESSAGES.emailArranged}
          </p>
        </div>
      )}

      {order.shippingAddress.delivery?.provider === "manual" && (
        <div className="border border-border p-5 max-w-sm ml-auto">
          <p className="text-xs font-light text-muted-foreground">
            We’ll contact you to arrange delivery and share the fee.
          </p>
        </div>
      )}

      <div className="border border-border p-5 space-y-2 max-w-sm ml-auto">
        <div className="flex justify-between text-sm">
          <span className="font-light text-muted-foreground">Subtotal</span>
          <span>{formatPrice(order.subtotal)}</span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="font-light text-muted-foreground">Delivery</span>
          {/* Delivery is quoted and paid after the order; older orders may carry a fee. */}
          <span>{order.shippingCost > 0
              ? formatPrice(order.shippingCost)
              : offlineMethod
                ? offlineMethod.label
                : order.shippingAddress.delivery?.free ||
                  (order.shippingAddress.delivery && order.shippingAddress.delivery.provider !== "manual")
                ? "Free"
                : DELIVERY_LINE_LABEL}</span>
        </div>
        {/* Only older orders carry VAT; it was removed from checkout in Dec 2026. */}
        {order.tax > 0 && (
          <div className="flex justify-between text-sm">
            <span className="font-light text-muted-foreground">VAT</span>
            <span>{formatPrice(order.tax)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm border-t border-border pt-2 font-medium">
          <span>Total</span>
          <span>{formatPrice(order.total)}</span>
        </div>
      </div>
    </div>
  )
}
