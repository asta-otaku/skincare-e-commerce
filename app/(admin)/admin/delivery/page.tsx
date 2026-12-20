"use client"

import { useEffect, useState } from "react"
import { Check, Plus, Save, Trash2 } from "lucide-react"
import { createAdminBrowserClient } from "@/lib/supabase/client"
import {
  DEFAULT_DELIVERY_SETTINGS,
  DELIVERY_TIMES,
  isSaleActive,
  normaliseDeliverySettings,
  type DeliverySettings,
} from "@/lib/delivery/settings"
import { cn } from "@/lib/utils"

const KEY = "delivery"
const inputClass =
  "w-full border border-border bg-background px-4 py-3 text-sm font-light outline-none focus:border-foreground"

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-[11px] font-light text-muted-foreground/80">{hint}</span>}
    </label>
  )
}

function NairaInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <input
      type="number"
      min={0}
      step={50}
      inputMode="numeric"
      value={Number.isFinite(value) ? value : 0}
      onChange={e => onChange(Math.max(0, Math.round(Number(e.target.value) || 0)))}
      className={inputClass}
    />
  )
}

/** Editable copy of the settings: areas and fallback prices as text, one per line. */
type Draft = Omit<DeliverySettings, "ibadanAreas" | "gigFallback"> & {
  lgas: { key: number; lga: string; areasText: string }[]
  fallbackDefault: number
  fallbackText: string
}

let keySeq = 0
function toDraft(s: DeliverySettings): Draft {
  return {
    standardFeeNgn: s.standardFeeNgn,
    expressFeeNgn: s.expressFeeNgn,
    sale: { ...s.sale },
    lgas: s.ibadanAreas.map(l => ({ key: ++keySeq, lga: l.lga, areasText: l.areas.join("\n") })),
    fallbackDefault: s.gigFallback.defaultFeeNgn,
    fallbackText: Object.entries(s.gigFallback.byState)
      .map(([state, fee]) => `${state}: ${fee}`)
      .join("\n"),
  }
}

function fromDraft(d: Draft): DeliverySettings {
  const byState: Record<string, number> = {}
  for (const line of d.fallbackText.split("\n")) {
    const m = /^\s*(.+?)\s*[:=,]\s*₦?\s*([\d,]+)\s*$/.exec(line)
    if (m) byState[m[1]] = Number(m[2].replace(/,/g, ""))
  }
  return normaliseDeliverySettings({
    standardFeeNgn: d.standardFeeNgn,
    expressFeeNgn: d.expressFeeNgn,
    sale: d.sale,
    ibadanAreas: d.lgas.map(l => ({
      lga: l.lga,
      areas: l.areasText.split("\n").map(a => a.trim()).filter(Boolean),
    })),
    gigFallback: { defaultFeeNgn: d.fallbackDefault, byState },
  })
}

export default function AdminDeliverySettingsPage() {
  const [draft, setDraft] = useState<Draft>(() => toDraft(DEFAULT_DELIVERY_SETTINGS))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const sb = createAdminBrowserClient()
      if (!sb) {
        setNotice({ kind: "info", text: "Supabase isn’t configured here: showing the defaults." })
        setLoading(false)
        return
      }
      const { data, error } = await sb.from("store_settings").select("value").eq("key", KEY).maybeSingle()
      if (cancelled) return
      if (error) {
        setNotice({
          kind: "error",
          text: `Could not load saved settings (${error.message}). Showing the defaults. If the store_settings table doesn’t exist yet, migration 034 needs to be applied before you can save.`,
        })
      } else if (data) {
        setDraft(toDraft(normaliseDeliverySettings(data.value)))
      }
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const preview = fromDraft(draft)
  const saleOn = isSaleActive(preview)
  const setSale = (patch: Partial<Draft["sale"]>) => setDraft(d => ({ ...d, sale: { ...d.sale, ...patch } }))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setNotice(null)
    const sb = createAdminBrowserClient()
    if (!sb) {
      setNotice({ kind: "error", text: "Supabase isn’t configured: nothing was saved." })
      setSaving(false)
      return
    }
    const value = fromDraft(draft)
    const { data: auth } = await sb.auth.getUser()
    const { error } = await sb.from("store_settings").upsert({
      key: KEY,
      value,
      updated_at: new Date().toISOString(),
      updated_by: auth.user?.id ?? null,
    })
    setSaving(false)
    if (error) {
      setNotice({ kind: "error", text: `Not saved: ${error.message}` })
      return
    }
    setDraft(toDraft(value))
    setSaved(true)
    setNotice({ kind: "info", text: "Saved. Checkout uses the new settings within about a minute." })
    setTimeout(() => setSaved(false), 2500)
  }

  return (
    <form onSubmit={save} className="admin-page">
      <div className="admin-page-header">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-medium">Delivery settings</h1>
          <p className="mt-0.5 text-xs font-light text-muted-foreground">
            Ibadan areas, delivery fees, sale free-delivery rules and GIG fallback prices.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving || loading}
          className={cn(
            "flex items-center gap-2 px-5 py-2.5 text-xs font-medium uppercase tracking-[0.15em] transition-colors",
            saved
              ? "bg-green-700 text-white"
              : "bg-foreground text-background hover:bg-gold hover:text-gold-foreground disabled:opacity-50",
          )}
        >
          {saved ? <Check className="size-3.5" /> : <Save className="size-3.5" />}
          {saved ? "Saved" : saving ? "Saving…" : "Save settings"}
        </button>
      </div>

      <div className="admin-page-body space-y-6">
        {notice && (
          <p
            role={notice.kind === "error" ? "alert" : "status"}
            className={cn(
              "border px-4 py-3 text-sm",
              notice.kind === "error"
                ? "border-destructive/30 bg-destructive/5 text-destructive"
                : "border-border bg-secondary",
            )}
          >
            {notice.text}
          </p>
        )}

        <section className="space-y-4 border border-border p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-medium uppercase tracking-[0.18em]">Sale delivery rules</h2>
            <span
              className={cn(
                "px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.12em]",
                saleOn ? "bg-green-700 text-white" : "bg-secondary text-muted-foreground",
              )}
            >
              {saleOn ? "On today" : "Off today"}
            </span>
          </div>
          <p className="text-sm font-light text-muted-foreground">
            While on, Ibadan pays the flat sale fee instead of Standard/Express, and orders whose items total
            (at original prices, before sale prices and discount codes) is <strong>more than</strong> the
            threshold get free delivery. The rules switch off by themselves after the end date (Lagos time).
          </p>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={draft.sale.enabled}
              onChange={e => setSale({ enabled: e.target.checked })}
              className="size-4 accent-foreground"
            />
            Use sale delivery rules between these dates
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First day" hint="Leave empty to start straight away.">
              <input
                type="date"
                value={draft.sale.startsOn}
                onChange={e => setSale({ startsOn: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Last day" hint="Free delivery ends after this day.">
              <input
                type="date"
                value={draft.sale.endsOn}
                onChange={e => setSale({ endsOn: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Ibadan flat fee during the sale (₦)">
              <NairaInput value={draft.sale.ibadanFlatFeeNgn} onChange={n => setSale({ ibadanFlatFeeNgn: n })} />
            </Field>
            <Field label="Ibadan: free delivery above (₦)">
              <NairaInput value={draft.sale.ibadanFreeAboveNgn} onChange={n => setSale({ ibadanFreeAboveNgn: n })} />
            </Field>
            <Field label="Other states: free delivery above (₦)">
              <NairaInput value={draft.sale.otherFreeAboveNgn} onChange={n => setSale({ otherFreeAboveNgn: n })} />
            </Field>
          </div>
        </section>

        <section className="space-y-4 border border-border p-6">
          <h2 className="text-xs font-medium uppercase tracking-[0.18em]">Ibadan delivery (outside a sale)</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Standard fee (₦)" hint={DELIVERY_TIMES.standard}>
              <NairaInput value={draft.standardFeeNgn} onChange={n => setDraft(d => ({ ...d, standardFeeNgn: n }))} />
            </Field>
            <Field label="Express fee (₦)" hint={DELIVERY_TIMES.express}>
              <NairaInput value={draft.expressFeeNgn} onChange={n => setDraft(d => ({ ...d, expressFeeNgn: n }))} />
            </Field>
          </div>
        </section>

        <section className="space-y-4 border border-border p-6">
          <h2 className="text-xs font-medium uppercase tracking-[0.18em]">Ibadan areas</h2>
          <p className="text-sm font-light text-muted-foreground">
            Only addresses in these LGAs get Ibadan delivery. The rest of Oyo State is arranged after the order
            (you contact the customer); other states use GIG. Shoppers can always pick “Other area in this LGA”, so
            a missing area never blocks an order.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            {draft.lgas.map((l, i) => (
              <div key={l.key} className="space-y-2 border border-border p-4">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Field label="LGA">
                      <input
                        value={l.lga}
                        onChange={e =>
                          setDraft(d => ({
                            ...d,
                            lgas: d.lgas.map((x, j) => (j === i ? { ...x, lga: e.target.value } : x)),
                          }))
                        }
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${l.lga || "this LGA"}`}
                    onClick={() => setDraft(d => ({ ...d, lgas: d.lgas.filter((_, j) => j !== i) }))}
                    className="flex size-11 items-center justify-center border border-border text-muted-foreground hover:border-destructive hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <Field label="Areas" hint="One per line.">
                  <textarea
                    rows={5}
                    value={l.areasText}
                    onChange={e =>
                      setDraft(d => ({
                        ...d,
                        lgas: d.lgas.map((x, j) => (j === i ? { ...x, areasText: e.target.value } : x)),
                      }))
                    }
                    className={inputClass}
                  />
                </Field>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setDraft(d => ({ ...d, lgas: [...d.lgas, { key: ++keySeq, lga: "", areasText: "" }] }))}
            className="flex items-center gap-2 border border-border px-4 py-2.5 text-xs font-medium uppercase tracking-[0.15em] hover:border-foreground"
          >
            <Plus className="size-3.5" /> Add LGA
          </button>
        </section>

        <section className="space-y-4 border border-border p-6">
          <h2 className="text-xs font-medium uppercase tracking-[0.18em]">GIG fallback prices</h2>
          <p className="text-sm font-light text-muted-foreground">
            Used only when GIG’s live rate can’t be loaded at checkout. With no price set, delivery is arranged after
            the order and you contact the customer. You choose the GIG terminal with the customer when you book.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Default fallback (₦)" hint="0 = no default.">
              <NairaInput value={draft.fallbackDefault} onChange={n => setDraft(d => ({ ...d, fallbackDefault: n }))} />
            </Field>
            <Field label="By state" hint="One per line, e.g. “Lagos: 4500”. Overrides the default.">
              <textarea
                rows={5}
                value={draft.fallbackText}
                onChange={e => setDraft(d => ({ ...d, fallbackText: e.target.value }))}
                className={inputClass}
              />
            </Field>
          </div>
        </section>
      </div>
    </form>
  )
}
