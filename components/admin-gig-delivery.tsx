"use client"

import { useState } from "react"
import { Truck, PackageCheck, Copy, Check, RefreshCw, X, Mail } from "lucide-react"
import type { Order } from "@/lib/orders"
import { useAdminAuth } from "@/components/admin-auth-provider"
import {
  OFFLINE_DELIVERY_METHODS,
  OFFLINE_DELIVERY_PROVIDER,
  OFFLINE_ORDER_MESSAGES,
} from "@/lib/offline-order"
import { COLLECT_DELIVERY, PRIVATE_CODE_MESSAGES } from "@/lib/private-codes"

function formatCurrency(n: number) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", minimumFractionDigits: 0 }).format(n)
}

/**
 * A pre-filled follow-up email for orders whose delivery is arranged after checkout. Opens in
 * the admin's own mail app (owner decision, Dec 2026: she contacts the customer herself).
 */
function followUpMailto(order: Order): string {
  const d = order.shippingAddress.delivery
  const a = order.shippingAddress
  const firstName = order.customer.name.split(" ")[0] || "there"
  const address = [a.address, a.apartment, a.city, a.state].filter(Boolean).join(", ")
  const body = [
    `Hi ${firstName},`,
    "",
    `Thank you for your order ${order.reference} with HAYDA SKINCo.`,
    "",
    d?.free
      ? `We're arranging delivery to ${address}. Delivery is free with our sale. We'll confirm when your order is on its way.`
      : `We're arranging delivery to ${address}. The delivery fee is ₦____ and it should arrive in about ____ working days. Please reply to confirm, and we'll send you a secure link to pay the fee.`,
    "",
    "Kind regards,",
    "HAYDA SKINCo.",
  ].join("\n")
  const subject = `Delivery for your order ${order.reference}`
  return `mailto:${encodeURIComponent(order.customer.email ?? "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

type TrackLatest = { status: string; reason?: string; at?: string } | null

/**
 * GIG delivery panel on the admin order detail. Lets an admin book the shipment
 * (after topping up the GIG wallet) and view the waybill + live tracking.
 */
export function AdminGigDelivery({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const delivery = order.shippingAddress.delivery
  const [booking, setBooking] = useState(false)
  const [notice, setNotice] = useState<{ kind: "error" | "ok"; message: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [tracking, setTracking] = useState(false)
  const [latest, setLatest] = useState<TrackLatest>(null)
  const [cancelling, setCancelling] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  // Nothing to show for legacy orders without a delivery snapshot.
  if (!delivery) return null

  // Orders the owner recorded: no booking, no fee request, only how it leaves the shop.
  if (delivery.provider === OFFLINE_DELIVERY_PROVIDER) {
    const M = OFFLINE_ORDER_MESSAGES
    const method = OFFLINE_DELIVERY_METHODS.find(m => m.value === delivery.method)
    const fee = order.shippingCost > 0 ? M.deliveryFeePaid(formatCurrency(order.shippingCost)) : M.deliveryNoFee
    const instruction =
      delivery.method === "pickup" ? M.deliveryCollected : delivery.method === "rider" ? M.deliveryRider : M.deliveryCourier
    return (
      <div className="border border-border p-5 space-y-2">
        <h2 className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.15em]">
          <Truck className="size-3.5" /> Delivery
        </h2>
        <p className="text-sm font-light text-muted-foreground">
          {method?.label ?? delivery.method}: {fee}. {instruction}
        </p>
      </div>
    )
  }

  // Collection from the owner (private code): no fee, no booking, nothing to send.
  if (delivery.provider === COLLECT_DELIVERY.provider) {
    return (
      <div className="border border-border p-5 space-y-2">
        <h2 className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.15em]">
          <Truck className="size-3.5" /> Delivery
        </h2>
        <p className="text-sm font-light text-muted-foreground">
          {PRIVATE_CODE_MESSAGES.collectTitle} {PRIVATE_CODE_MESSAGES.adminCollect}
        </p>
      </div>
    )
  }

  // Non-GIG zones: no GIG booking. Rider/flat (Ibadan) is prepaid; manual zones need follow-up.
  // GIG fallback orders have no terminal yet: the owner books those in her GIG account.
  if (delivery.provider !== "gig" || delivery.fallback || delivery.mode === "home") {
    const fee = delivery.free ? "Free delivery (sale)" : `${formatCurrency(order.shippingCost)} paid at checkout`
    const label =
      delivery.provider === "gig" && delivery.mode === "home"
        ? `GIG home delivery to the customer’s address — ${fee}. Create the waybill (home delivery) in your GIG account.`
        : delivery.provider === "gig"
        ? `GIG delivery — ${fee}. GIG’s live rate was unavailable at checkout, so the fallback price applied. Confirm the nearest GIG terminal with the customer, then create the waybill in your GIG account.`
        : delivery.provider === "rider"
          ? `${delivery.label ?? "Ibadan delivery"} by your rider — ${fee}.${delivery.eta ? ` Promised: ${delivery.eta.toLowerCase()}.` : ""} Area: ${[delivery.area, delivery.lga].filter(Boolean).join(", ")}${delivery.areaListed === false ? " (not on the area list; check the address line)" : ""}.`
          : delivery.provider === "flat"
        ? `Ibadan flat delivery — ${formatCurrency(order.shippingCost)} paid at checkout. Fulfil via your Ibadan delivery process.`
        : delivery.zone === "oyo_manual" || delivery.reason === "oyo_outside_ibadan"
          ? "Oyo State, outside Ibadan — no delivery fee charged. Contact the customer to arrange delivery."
          : delivery.reason === "gig_unavailable"
            ? "GIG couldn’t price this address at checkout — no delivery fee charged. Contact the customer to arrange delivery."
            : "Delivery arranged after the order — no delivery fee charged. Contact the customer to arrange delivery."
    const manual = delivery.provider === "manual"
    const freeNote =
      manual && delivery.free
        ? "This order qualifies for free delivery under the sale: don’t charge the customer for delivery."
        : null
    const followUp = manual && order.customer.email ? followUpMailto(order) : null
    // Orders the owner books in her own GIG account: she records the waybill here so the
    // shipped email includes it.
    const takesWaybill =
      order.paymentStatus === "paid" &&
      (manual || (delivery.provider === "gig" && (delivery.mode === "home" || delivery.fallback === true)))
    return (
      <div className="border border-border p-5 space-y-2">
        <h2 className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.15em]">
          <Truck className="size-3.5" /> Delivery
        </h2>
        <p className="text-sm font-light text-muted-foreground">{label}</p>
        {freeNote && <p className="text-sm font-medium text-success">{freeNote}</p>}
        {followUp && (
          <a
            href={followUp}
            className="inline-flex items-center gap-2 border border-border px-4 py-2.5 text-xs font-medium uppercase tracking-[0.15em] hover:border-foreground"
          >
            <Mail className="size-3.5" /> Email customer about delivery
          </a>
        )}
        {manual && !delivery.free && order.paymentStatus === "paid" && (
          <DeliveryFeeLink order={order} onChanged={onChanged} />
        )}
        {takesWaybill && <ManualWaybill order={order} onChanged={onChanged} />}
      </div>
    )
  }

  const waybill = delivery.waybill
  const paid = order.paymentStatus === "paid"

  async function book() {
    setBooking(true)
    setNotice(null)
    try {
      const res = await fetch("/api/admin/gig/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: order.reference }),
      })
      const data = await res.json()
      if (res.ok && data.ok) {
        setNotice({
          kind: "ok",
          message: data.alreadyBooked ? `Already booked. Waybill ${data.waybill}.` : `Booked. Waybill ${data.waybill}.`,
        })
        onChanged()
      } else {
        setNotice({ kind: "error", message: data.error ?? "Booking failed." })
      }
    } catch {
      setNotice({ kind: "error", message: "Network error. Please try again." })
    } finally {
      setBooking(false)
    }
  }

  async function refreshTracking() {
    if (!waybill) return
    setTracking(true)
    try {
      const res = await fetch(`/api/admin/gig/track?waybill=${encodeURIComponent(waybill)}`)
      const data = await res.json()
      if (res.ok) setLatest(data.latest ?? null)
      else setNotice({ kind: "error", message: data.error ?? "Could not fetch tracking." })
    } catch {
      setNotice({ kind: "error", message: "Could not fetch tracking." })
    } finally {
      setTracking(false)
    }
  }

  async function cancelBooking() {
    setConfirmOpen(false)
    setCancelling(true)
    setNotice(null)
    try {
      const res = await fetch("/api/admin/gig/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: order.reference }),
      })
      const data = await res.json()
      if (res.ok && data.ok) {
        setNotice({
          kind: "ok",
          message: data.returnWaybill
            ? `Cancelled. A return waybill (${data.returnWaybill}) was issued.`
            : "Shipment cancelled.",
        })
        setLatest(null)
        onChanged()
      } else {
        setNotice({ kind: "error", message: data.error ?? "Cancellation failed." })
      }
    } catch {
      setNotice({ kind: "error", message: "Network error. Please try again." })
    } finally {
      setCancelling(false)
    }
  }

  function copyWaybill() {
    if (!waybill) return
    navigator.clipboard.writeText(waybill)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="border border-border p-5 space-y-3">
      <h2 className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.15em]">
        <Truck className="size-3.5" /> GIG Delivery
      </h2>

      <div className="space-y-1 text-xs font-light text-muted-foreground">
        <p className="text-sm font-medium text-foreground">
          Terminal Pickup — {delivery.serviceCentreName ?? "GIG terminal"}
        </p>
        {delivery.address && <p>{delivery.address}</p>}
        {delivery.stationName && <p>Station: {delivery.stationName}</p>}
        <p>Fee charged: {formatCurrency(order.shippingCost)}</p>
      </div>

      {waybill ? (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center gap-2">
            <PackageCheck className="size-4 text-success" />
            <button
              type="button"
              onClick={copyWaybill}
              className="flex items-center gap-1.5 font-mono text-sm text-foreground hover:text-gold"
              aria-label={`Copy waybill ${waybill}`}
            >
              {waybill}
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </button>
          </div>
          <button
            type="button"
            onClick={refreshTracking}
            disabled={tracking}
            className="flex items-center gap-1.5 text-xs text-gold hover:underline disabled:opacity-50"
          >
            <RefreshCw className={tracking ? "size-3.5 animate-spin" : "size-3.5"} />
            {tracking ? "Checking…" : "Refresh tracking"}
          </button>
          {latest && (
            <p className="text-xs font-light text-muted-foreground">
              Latest: <span className="font-medium text-foreground">{latest.reason ?? latest.status}</span>
              {latest.at ? ` · ${latest.at}` : ""}
            </p>
          )}
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={cancelling}
            className="mt-1 flex w-full items-center justify-center gap-1.5 border border-destructive/40 px-4 py-2 text-xs font-medium uppercase tracking-[0.12em] text-destructive hover:bg-destructive/5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X aria-hidden className="size-3.5" />
            {cancelling ? "Cancelling…" : "Cancel GIG shipment"}
          </button>
        </div>
      ) : (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-xs font-light text-muted-foreground">
            Top up the GIG wallet first — booking debits it.
          </p>
          <button
            type="button"
            onClick={book}
            disabled={booking || !paid}
            className="w-full border border-gold bg-lavender px-4 py-2 text-xs font-medium uppercase tracking-[0.12em] text-gold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {booking ? "Booking…" : paid ? "Book with GIG" : "Book after payment"}
          </button>
        </div>
      )}

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={
            notice.kind === "error"
              ? "border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              : "border border-success/30 bg-success/5 px-3 py-2 text-xs text-success"
          }
        >
          {notice.message}
        </p>
      )}

      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-sm"
          onClick={() => setConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-gig-title"
            className="w-full max-w-md border border-border bg-background p-6 shadow-2xl"
            onClick={e => e.stopPropagation()}
            onKeyDown={e => e.key === "Escape" && setConfirmOpen(false)}
          >
            <h2 id="cancel-gig-title" className="font-serif text-xl font-medium">Cancel GIG shipment?</h2>
            <p className="mt-2 text-sm font-light text-muted-foreground">
              This cancels waybill <span className="font-mono text-foreground">{waybill}</span> at GIG and refunds the wallet.
              You can book again afterwards. If it was already picked up, GIG issues a return waybill.
            </p>
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="flex-1 border border-border py-2.5 text-xs font-medium uppercase tracking-[0.15em] hover:bg-muted"
              >
                Keep shipment
              </button>
              <button
                type="button"
                onClick={cancelBooking}
                autoFocus
                className="flex-1 border border-destructive/40 bg-destructive/5 py-2.5 text-xs font-medium uppercase tracking-[0.15em] text-destructive hover:bg-destructive/10"
              >
                Cancel shipment
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Waybill for a parcel booked in the owner's own GIG account. Saved on the order; the
 * "Shipped" email includes it, so save it before marking the order shipped.
 */
function ManualWaybill({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const saved = order.shippingAddress.delivery?.waybill ?? ""
  const [value, setValue] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ kind: "error" | "ok"; message: string } | null>(null)
  const dirty = value.trim().toUpperCase() !== saved

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setNotice(null)
    try {
      const res = await fetch("/api/admin/orders/waybill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: order.reference, waybill: value }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Could not save the waybill.")
      setNotice({ kind: "ok", message: data.waybill ? `Waybill ${data.waybill} saved.` : "Waybill removed." })
      onChanged()
    } catch (err) {
      setNotice({ kind: "error", message: err instanceof Error ? err.message : "Could not save the waybill." })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="space-y-2 border-t border-border pt-3" data-testid="manual-waybill">
      <label htmlFor={`waybill-${order.reference}`} className="block text-[10px] font-medium uppercase tracking-[0.15em]">
        GIG waybill
      </label>
      <p className="text-xs font-light text-muted-foreground">
        If you book this parcel with GIG yourself, save the waybill here before marking the order shipped: the
        customer’s “on its way” email includes it.
      </p>
      <div className="flex gap-2">
        <input
          id={`waybill-${order.reference}`}
          value={value}
          onChange={e => setValue(e.target.value)}
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 border border-border bg-background px-3 py-2 font-mono text-sm uppercase outline-none focus:border-foreground"
        />
        <button
          type="submit"
          disabled={saving || !dirty}
          className="border border-foreground bg-foreground px-4 py-2 text-xs font-medium uppercase tracking-[0.15em] text-background disabled:opacity-40"
        >
          {saving ? "Saving…" : saved && !value.trim() ? "Remove" : "Save"}
        </button>
      </div>
      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "text-xs text-destructive" : "text-xs text-success"}>
          {notice.message}
        </p>
      )}
    </form>
  )
}

/**
 * Arranged-after-order delivery: the owner sets the fee and the customer gets an email with a
 * Paystack link (lib/delivery-fee.ts). Store owner only (the route refuses sub admins).
 */
function DeliveryFeeLink({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const fr = order.shippingAddress.delivery?.feeRequest
  const [amount, setAmount] = useState(fr ? String(fr.amountNgn) : "")
  const [note, setNote] = useState(fr?.note ?? "")
  const [sending, setSending] = useState(false)
  const [copied, setCopied] = useState(false)
  const [notice, setNotice] = useState<{ kind: "error" | "ok"; message: string } | null>(null)
  const closed = order.status === "cancelled" || order.status === "refunded"
  const linkPath = fr ? `/pay/delivery/${encodeURIComponent(order.reference)}?t=${encodeURIComponent(fr.token)}` : ""
  const { session } = useAdminAuth()

  if (fr?.status === "paid") {
    return (
      <p className="border-t border-border pt-3 text-sm font-medium text-success" data-testid="delivery-fee-paid">
        Delivery fee {formatCurrency(fr.amountNgn)} paid{fr.paidAt ? ` on ${new Date(fr.paidAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
        {fr.paidReference ? <span className="block font-mono text-[11px] font-light text-muted-foreground">Paystack {fr.paidReference}</span> : null}
      </p>
    )
  }

  // Only the store owner can set a fee (the route refuses sub admins).
  if (session?.role === "sub_admin") {
    return fr ? (
      <p className="border-t border-border pt-3 text-xs font-light text-muted-foreground">
        Delivery fee link: {formatCurrency(fr.amountNgn)} requested, not paid yet.
      </p>
    ) : null
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const amountNgn = Math.round(Number(amount))
    if (!window.confirm(`Email ${order.customer.email || "the customer"} a link to pay ${formatCurrency(amountNgn)} for delivery?`)) return
    setSending(true)
    setNotice(null)
    try {
      const res = await fetch("/api/admin/orders/delivery-fee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: order.reference, amountNgn, note }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Could not send the link.")
      setNotice({
        kind: "ok",
        message: data.emailed
          ? "Payment link emailed to the customer."
          : "Link saved, but the email wasn’t sent: copy the link and send it on WhatsApp.",
      })
      onChanged()
    } catch (err) {
      setNotice({ kind: "error", message: err instanceof Error ? err.message : "Could not send the link." })
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={send} className="space-y-2 border-t border-border pt-3" data-testid="delivery-fee-link">
      <p className="text-[10px] font-medium uppercase tracking-[0.15em]">Delivery fee link</p>
      {fr ? (
        <p className="text-xs font-light text-muted-foreground">
          {formatCurrency(fr.amountNgn)} requested {new Date(fr.sentAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, not paid yet.
          Change the amount and send again if needed; the link stays the same.
        </p>
      ) : (
        <p className="text-xs font-light text-muted-foreground">
          Once you’ve agreed the delivery, set the fee: the customer gets an email with a secure Paystack link.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <label className="sr-only" htmlFor={`fee-${order.reference}`}>Delivery fee (₦)</label>
        <input
          id={`fee-${order.reference}`}
          type="number"
          inputMode="numeric"
          min={100}
          max={500000}
          step={1}
          required
          placeholder="Fee in ₦"
          value={amount}
          onChange={e => setAmount(e.target.value)}
          disabled={closed}
          className="w-32 border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground"
        />
        <label className="sr-only" htmlFor={`fee-note-${order.reference}`}>Note to the customer (optional)</label>
        <input
          id={`fee-note-${order.reference}`}
          placeholder="Note (optional), e.g. arrives in 3 to 5 working days"
          maxLength={300}
          value={note}
          onChange={e => setNote(e.target.value)}
          disabled={closed}
          className="min-w-0 flex-1 border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={sending || closed || !amount}
          className="border border-foreground bg-foreground px-4 py-2 text-xs font-medium uppercase tracking-[0.15em] text-background disabled:opacity-40"
        >
          {sending ? "Sending…" : fr ? "Update and resend" : "Send payment link"}
        </button>
        {linkPath && (
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(`${window.location.origin}${linkPath}`)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
            className="inline-flex items-center gap-2 border border-border px-4 py-2 text-xs font-medium uppercase tracking-[0.15em] hover:border-foreground"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "Copied" : "Copy link"}
          </button>
        )}
      </div>
      {closed && <p className="text-xs text-muted-foreground">The order is {order.status}: no fee can be requested.</p>}
      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "text-xs text-destructive" : "text-xs text-success"}>
          {notice.message}
        </p>
      )}
    </form>
  )
}
