"use client"

import { useState, type FormEvent } from "react"
import { PAYMENT_METHOD_LABELS, type Order } from "@/lib/orders"
import { formatPrice } from "@/lib/products"
import {
  OFFLINE_ORDER_MESSAGES as M,
  OFFLINE_PAYMENT_METHODS,
  checkAmountReceived,
  type OfflinePaymentMethod,
} from "@/lib/offline-order"
import { cn } from "@/lib/utils"

const ENDPOINT = "/api/admin/orders/mark-paid"
const inputClass =
  "w-full border border-border bg-background px-4 py-3 text-sm font-light outline-none focus:border-foreground"

const wholeNaira = (text: string) => Math.max(0, Math.round(Number(text.replace(/,/g, "")) || 0))

/**
 * Owner only: records that a customer paid an unpaid checkout order outside the website.
 * The server decides everything (amount, stock, status); this only collects the details.
 */
export function AdminMarkPaid({
  order,
  waiting,
  onChanged,
}: {
  order: Order
  /** Shown beside the button: why the order is waiting. */
  waiting: string
  onChanged: (notice: { kind: "error" | "ok"; message: string }) => void
}) {
  const [open, setOpen] = useState(false)
  const [method, setMethod] = useState<OfflinePaymentMethod | null>(null)
  const [amount, setAmount] = useState("")
  const [reference, setReference] = useState("")
  const [note, setNote] = useState("")
  const [sendEmail, setSendEmail] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mismatch = amount.trim() ? checkAmountReceived(order.total, wholeNaira(amount)) : null

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    setError(null)
    if (!method) return setError(M.noMethod)
    const wrong = checkAmountReceived(order.total, wholeNaira(amount))
    if (wrong) return setError(wrong)

    setSaving(true)
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          reference: order.reference,
          payment: { method, amountNgn: wholeNaira(amount), reference, note },
          sendEmail,
        }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && (json?.alreadyPaid || json?.reference)) {
        setSaving(false)
        setOpen(false)
        if (json.alreadyPaid) onChanged({ kind: "ok", message: M.alreadyPaid })
        else if (json.checkPaystack) onChanged({ kind: "error", message: M.checkPaystack })
        else if (json.settledRecorded === false) onChanged({
            kind: "error",
            message: json.noteSaved === false ? `${M.markedPaidUnconfirmed} ${M.noteNotSaved(note)}` : M.markedPaidUnconfirmed,
          })
        else if (json.noteSaved === false) onChanged({ kind: "error", message: M.noteNotSaved(note) })
        else onChanged({ kind: "ok", message: json.hasAccount === false ? M.markedPaidNoAccount : M.markedPaid })
      } else {
        const message = json?.error ?? M.saveFailed
        setSaving(false)
        // The page shows the answer in its own notice, which outlives this form. A 409 means the
        // order changed under the page: the form closes and the page shows what it is now.
        if (res.status === 409) setOpen(false)
        else setError(message)
        onChanged({ kind: "error", message })
      }
    } catch {
      setError(M.saveFailed)
      setSaving(false)
      onChanged({ kind: "error", message: M.saveFailed })
    }
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-3 border border-gold/30 bg-gold/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p role="status" className="text-sm font-light">
          {waiting}
        </p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full shrink-0 bg-foreground px-4 py-2.5 text-xs font-medium uppercase tracking-[0.15em] text-background transition-colors hover:bg-gold hover:text-gold-foreground sm:w-auto"
        >
          {M.markPaidButton}
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 border border-border p-5" aria-label={M.markPaidTitle}>
      <div className="space-y-1">
        <h2 className="text-xs font-medium uppercase tracking-[0.15em]">{M.markPaidTitle}</h2>
        <p className="text-xs font-light text-muted-foreground">{M.markPaidHint(formatPrice(order.total))}</p>
      </div>
      <div role="radiogroup" aria-label={M.sectionPayment} className="flex flex-wrap gap-2">
        {OFFLINE_PAYMENT_METHODS.map(m => (
          <label
            key={m}
            className={cn(
              "flex cursor-pointer items-center gap-2 border px-4 py-2 text-sm font-light",
              "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
              method === m ? "border-foreground bg-foreground text-background" : "border-border",
            )}
          >
            <input
              type="radio"
              name="mark-paid-method"
              value={m}
              checked={method === m}
              onChange={() => {
                setMethod(m)
                setError(null)
              }}
              className="sr-only"
            />
            {PAYMENT_METHOD_LABELS[m]}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{M.amountReceived}</span>
        <input required inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{M.paymentReference}</span>
        <input value={reference} onChange={e => setReference(e.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{M.note}</span>
        <input value={note} onChange={e => setNote(e.target.value)} className={inputClass} />
      </label>
      <label className="flex items-center gap-2 text-sm font-light">
        <input type="checkbox" checked={sendEmail} onChange={e => setSendEmail(e.target.checked)} />
        {M.sendEmail}
      </label>
      {mismatch && (
        <p role="alert" className="text-sm font-light text-destructive">
          {mismatch}
        </p>
      )}
      {error && error !== mismatch && (
        <p role="alert" className="text-sm font-light text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={saving}
          className="border border-foreground bg-foreground px-5 py-2.5 text-xs font-light uppercase tracking-[0.15em] text-background transition-colors hover:bg-foreground/90 disabled:opacity-50"
        >
          {saving ? M.saving : M.markPaidSave}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setOpen(false)
            setError(null)
          }}
          className="border border-border px-5 py-2.5 text-xs font-light uppercase tracking-[0.15em] disabled:opacity-50"
        >
          {M.markPaidCancel}
        </button>
      </div>
    </form>
  )
}
