"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { AdminBackLink } from "@/components/admin-list-state"
import { getAdminProductsPage } from "@/lib/supabase/products"
import { formatPrice, type Product } from "@/lib/products"
import { PAYMENT_METHOD_LABELS } from "@/lib/orders"
import {
  OFFLINE_DELIVERY_METHODS,
  OFFLINE_ORDER_MESSAGES as M,
  OFFLINE_PAYMENT_METHODS,
  checkAmountReceived,
  type OfflineDeliveryMethod,
  type OfflinePaymentMethod,
} from "@/lib/offline-order"
import { cn } from "@/lib/utils"

const ENDPOINT = "/api/admin/orders/create"
const inputClass =
  "w-full border border-border bg-background px-4 py-3 text-sm font-light outline-none focus:border-foreground"

type Line = {
  key: number
  productId: string
  name: string
  sizes: string[]
  variantLabel: string
  quantity: number
}

type Preview = {
  lines: { productId: string; name: string; price: number; quantity: number }[]
  subtotal: number
  deliveryFee: number
  discount: number
  total: number
}

type PreviewResult = { key: string; data: Preview | null; error: string | null }

const wholeNaira = (text: string) => Math.max(0, Math.round(Number(text.replace(/,/g, "")) || 0))

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-[11px] font-light text-muted-foreground/80">{hint}</span>}
    </label>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 border border-border p-5">
      <h2 className="text-xs font-medium uppercase tracking-[0.15em]">{title}</h2>
      {children}
    </section>
  )
}

export default function NewOfflineOrderPage() {
  const router = useRouter()
  const lineSeq = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // One key per form: a double click or a retry after a lost answer cannot save two orders.
  const [idempotencyKey] = useState(() => crypto.randomUUID())

  const [search, setSearch] = useState("")
  const [searchDone, setSearchDone] = useState<{ q: string; products: Product[] } | null>(null)
  const [lines, setLines] = useState<Line[]>([])

  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [address, setAddress] = useState("")
  const [city, setCity] = useState("")
  const [state, setState] = useState("")

  const [deliveryMethod, setDeliveryMethod] = useState<OfflineDeliveryMethod>(
    OFFLINE_DELIVERY_METHODS[0].value,
  )
  const [deliveryFee, setDeliveryFee] = useState("0")
  const [discount, setDiscount] = useState("")

  const [paymentMethod, setPaymentMethod] = useState<OfflinePaymentMethod | null>(null)
  const [amount, setAmount] = useState("")
  const [reference, setReference] = useState("")
  const [note, setNote] = useState("")
  const [sendEmail, setSendEmail] = useState(false)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  // Product search (debounced). Unpublished products are found too; the preview refuses them.
  const q = search.trim()
  useEffect(() => {
    if (!q) return
    let cancelled = false
    const t = setTimeout(() => {
      getAdminProductsPage({ search: q, pageSize: 8 })
        .then(({ products }) => {
          if (!cancelled) setSearchDone({ q, products })
        })
        .catch(() => {
          if (!cancelled) setSearchDone({ q, products: [] })
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [q])
  const results = q && searchDone?.q === q ? searchDone.products : null

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  function addProduct(p: Product) {
    const sizes = (p.variants ?? []).map(v => v.label)
    setLines(prev => {
      const same = prev.find(l => l.productId === p.id && l.variantLabel === (sizes[0] ?? ""))
      if (same) return prev.map(l => (l === same ? { ...l, quantity: l.quantity + 1 } : l))
      return [
        ...prev,
        {
          key: ++lineSeq.current,
          productId: p.id,
          name: p.name,
          sizes,
          variantLabel: sizes[0] ?? "",
          quantity: 1,
        },
      ]
    })
  }

  const patchLine = (key: number, patch: Partial<Line>) =>
    setLines(prev => prev.map(l => (l.key === key ? { ...l, ...patch } : l)))

  const itemsPayload = lines.map(l => ({
    productId: l.productId,
    quantity: l.quantity,
    ...(l.variantLabel ? { variantLabel: l.variantLabel } : {}),
  }))
  const delivery = { method: deliveryMethod, feeNgn: wholeNaira(deliveryFee) }
  const discountNgn = wholeNaira(discount)

  // Totals come only from the route's preview; the browser never prices anything.
  const previewKey = JSON.stringify([itemsPayload, delivery, discountNgn])
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null)
  useEffect(() => {
    if (!lines.length) return
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const res = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ preview: true, items: itemsPayload, delivery, discountNgn }),
          signal: ctrl.signal,
        })
        const json = await res.json().catch(() => null)
        if (res.ok && json) setPreviewResult({ key: previewKey, data: json as Preview, error: null })
        else setPreviewResult({ key: previewKey, data: null, error: json?.error ?? M.previewFailed })
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setPreviewResult({ key: previewKey, data: null, error: M.previewFailed })
        }
      }
    }, 400)
    return () => {
      ctrl.abort()
      clearTimeout(t)
    }
    // previewKey stands for the three inputs it is built from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey])

  const current = lines.length && previewResult?.key === previewKey ? previewResult : null
  const preview = current?.data ?? null
  const working = lines.length > 0 && !current
  const mismatch = preview && amount.trim() ? checkAmountReceived(preview.total, wholeNaira(amount)) : null

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving || done) return
    setError(null)
    if (!lines.length) return setError(M.noProducts)
    if (!paymentMethod) return setError(M.noMethod)
    if (!preview) return setError(current?.error ?? M.workingOutTotal)
    const wrong = checkAmountReceived(preview.total, wholeNaira(amount))
    if (wrong) return setError(wrong)

    setSaving(true)
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: itemsPayload,
          customer: { firstName, lastName, email, phone, address, city, state },
          delivery,
          discountNgn,
          payment: { method: paymentMethod, amountNgn: wholeNaira(amount), reference, note },
          sendEmail,
          idempotencyKey,
          preview: false,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.reference) {
        setError(json?.error ?? M.saveFailed)
        setSaving(false)
        return
      }
      setDone(json.alreadySaved ? M.alreadySaved : M.saved(json.reference))
      // Leave the message on screen long enough to read before opening the order.
      timer.current = setTimeout(
        () => router.push(`/admin/orders/${encodeURIComponent(json.reference)}`),
        1200,
      )
    } catch {
      setError(M.saveFailed)
      setSaving(false)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="flex items-center gap-3 sm:gap-4">
          <AdminBackLink
            section="/admin/orders"
            className="flex size-8 shrink-0 items-center justify-center border border-border text-muted-foreground hover:border-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
          </AdminBackLink>
          <h1 className="font-serif text-2xl font-medium">{M.pageTitle}</h1>
        </div>
      </div>

      <form onSubmit={onSubmit} className="admin-page-body max-w-3xl space-y-6">
        <Section title={M.sectionItems}>
          <Field label={M.searchProducts}>
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className={inputClass}
            />
          </Field>
          {results && (
            <ul className="divide-y divide-border border border-border">
              {results.length === 0 ? (
                <li className="px-4 py-3 text-sm font-light text-muted-foreground">{M.noResults(q)}</li>
              ) : (
                results.map(p => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <span className="min-w-0 truncate text-sm font-light">{p.name}</span>
                    <button
                      type="button"
                      onClick={() => addProduct(p)}
                      aria-label={`${M.add} ${p.name}`}
                      className="border border-border px-3 py-1.5 text-[11px] font-light uppercase tracking-[0.12em] hover:border-foreground"
                    >
                      {M.add}
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}

          {lines.length === 0 ? (
            <p className="text-sm font-light text-muted-foreground">{M.noItems}</p>
          ) : (
            <ul className="space-y-3">
              {lines.map(l => {
                const priced = preview?.lines[lines.indexOf(l)]
                return (
                  <li key={l.key} className="flex flex-wrap items-end gap-3 border border-border p-3">
                    <p className="min-w-0 flex-1 basis-48 text-sm font-medium">{l.name}</p>
                    {l.sizes.length > 0 && (
                      <Field label={M.size}>
                        <select
                          value={l.variantLabel}
                          onChange={e => patchLine(l.key, { variantLabel: e.target.value })}
                          className={cn(inputClass, "w-auto")}
                        >
                          {l.sizes.map(s => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                    <Field label={M.quantity}>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={l.quantity}
                        onChange={e =>
                          patchLine(l.key, { quantity: Math.max(1, Math.floor(Number(e.target.value)) || 1) })
                        }
                        className={cn(inputClass, "w-24")}
                      />
                    </Field>
                    {priced && (
                      <p className="pb-3 text-sm font-light">{formatPrice(priced.price * priced.quantity)}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => setLines(prev => prev.filter(x => x.key !== l.key))}
                      className="pb-3 text-[11px] font-light uppercase tracking-[0.12em] text-muted-foreground underline hover:text-foreground"
                    >
                      {M.remove}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Section>

        <Section title={M.sectionCustomer}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={M.firstName}>
              <input required value={firstName} onChange={e => setFirstName(e.target.value)} className={inputClass} />
            </Field>
            <Field label={M.lastName}>
              <input required value={lastName} onChange={e => setLastName(e.target.value)} className={inputClass} />
            </Field>
            <Field label={M.email} hint={M.emailHint}>
              <input
                required
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label={M.phone}>
              <input required type="tel" value={phone} onChange={e => setPhone(e.target.value)} className={inputClass} />
            </Field>
            <div className="sm:col-span-2">
              <Field label={M.address}>
                <input value={address} onChange={e => setAddress(e.target.value)} className={inputClass} />
              </Field>
            </div>
            <Field label={M.city}>
              <input value={city} onChange={e => setCity(e.target.value)} className={inputClass} />
            </Field>
            <Field label={M.state}>
              <input value={state} onChange={e => setState(e.target.value)} className={inputClass} />
            </Field>
          </div>
        </Section>

        <Section title={M.sectionDelivery}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={M.sectionDelivery}>
              <select
                value={deliveryMethod}
                onChange={e => setDeliveryMethod(e.target.value as OfflineDeliveryMethod)}
                className={inputClass}
              >
                {OFFLINE_DELIVERY_METHODS.map(m => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={M.deliveryFee}>
              <input
                inputMode="numeric"
                value={deliveryFee}
                onChange={e => setDeliveryFee(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label={M.agreedDiscountField}>
              <input
                inputMode="numeric"
                value={discount}
                onChange={e => setDiscount(e.target.value)}
                className={inputClass}
              />
            </Field>
          </div>

          <div className="space-y-1.5 border-t border-border pt-4 text-sm" aria-live="polite">
            {working && <p className="font-light text-muted-foreground">{M.workingOutTotal}</p>}
            {current?.error && <p className="font-light text-destructive">{current.error}</p>}
            {preview && (
              <dl className="space-y-1.5">
                <div className="flex justify-between font-light">
                  <dt>{M.subtotal}</dt>
                  <dd>{formatPrice(preview.subtotal)}</dd>
                </div>
                <div className="flex justify-between font-light">
                  <dt>{M.delivery}</dt>
                  <dd>{formatPrice(preview.deliveryFee)}</dd>
                </div>
                {preview.discount > 0 && (
                  <div className="flex justify-between font-light">
                    <dt>{M.agreedDiscount}</dt>
                    <dd>{formatPrice(-preview.discount)}</dd>
                  </div>
                )}
                <div className="flex justify-between font-medium">
                  <dt>{M.orderTotal}</dt>
                  <dd data-testid="order-total">{formatPrice(preview.total)}</dd>
                </div>
              </dl>
            )}
          </div>
        </Section>

        <Section title={M.sectionPayment}>
          <div role="radiogroup" aria-label={M.sectionPayment} className="flex flex-wrap gap-2">
            {OFFLINE_PAYMENT_METHODS.map(m => (
              <label
                key={m}
                className={cn(
                  "flex cursor-pointer items-center gap-2 border px-4 py-2 text-sm font-light",
                  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                  paymentMethod === m ? "border-foreground bg-foreground text-background" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="payment-method"
                  value={m}
                  checked={paymentMethod === m}
                  onChange={() => {
                    setPaymentMethod(m)
                    setError(null)
                  }}
                  className="sr-only"
                />
                {PAYMENT_METHOD_LABELS[m]}
              </label>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={M.amountReceived}>
              <input
                required
                inputMode="numeric"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label={M.paymentReference}>
              <input value={reference} onChange={e => setReference(e.target.value)} className={inputClass} />
            </Field>
            <div className="sm:col-span-2">
              <Field label={M.note}>
                <input value={note} onChange={e => setNote(e.target.value)} className={inputClass} />
              </Field>
            </div>
          </div>
          {mismatch && (
            <p role="alert" className="text-sm font-light text-destructive">
              {mismatch}
            </p>
          )}
          <label className="flex items-center gap-2 text-sm font-light">
            <input type="checkbox" checked={sendEmail} onChange={e => setSendEmail(e.target.checked)} />
            {M.sendEmail}
          </label>
        </Section>

        {error && error !== mismatch && (
          <p role="alert" className="text-sm font-light text-destructive">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-sm font-medium">
            {done}
          </p>
        )}
        <button
          type="submit"
          disabled={saving || Boolean(done)}
          className="border border-foreground bg-foreground px-6 py-3 text-xs font-light uppercase tracking-[0.15em] text-background transition-colors hover:bg-foreground/90 disabled:opacity-50"
        >
          {saving ? M.saving : M.save}
        </button>
      </form>
    </div>
  )
}
