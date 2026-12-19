"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { useAdminAuth } from "@/components/admin-auth-provider"
import { ADMIN_HOME } from "@/lib/admin-routes"
import {
  PRIVATE_CODE_MESSAGES as M,
  privateCodeAdminLabel,
  privateCodeDiscountLabel,
  type PrivateCodeRow,
} from "@/lib/private-codes"
import { getWhatsAppNumber } from "@/lib/whatsapp"
import { cn } from "@/lib/utils"

const ENDPOINT = "/api/admin/codes"
const inputClass =
  "w-full border border-border bg-background px-4 py-3 text-sm font-light outline-none focus:border-foreground"

type Load = { state: "loading" } | { state: "unavailable" } | { state: "error" } | { state: "ready"; codes: PrivateCodeRow[] }
type Notice = { kind: "error" | "ok"; message: string }
type DiscountKind = "pct" | "ngn"

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
}

export default function AdminCodesPage() {
  // The server layout already sends sub admins away; this covers local mock mode, where the role
  // only exists in the browser session.
  const { session } = useAdminAuth()
  const router = useRouter()
  useEffect(() => {
    if (session?.role === "sub_admin") router.replace(ADMIN_HOME.sub_admin)
  }, [session?.role, router])

  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current)
  }, [])

  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [reloadTick, setReloadTick] = useState(0)
  const reload = useCallback(() => setReloadTick(t => t + 1), [])

  const [email, setEmail] = useState("")
  const [label, setLabel] = useState("")
  const [kind, setKind] = useState<DiscountKind>("pct")
  const [amount, setAmount] = useState("")
  const [allowCollect, setAllowCollect] = useState(true)
  const [expiresOn, setExpiresOn] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [turningOff, setTurningOff] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(ENDPOINT)
      .then(async res => {
        const json = await res.json().catch(() => null)
        if (cancelled) return
        if (res.ok && Array.isArray(json?.codes)) setLoad({ state: "ready", codes: json.codes })
        else setLoad({ state: res.status === 503 ? "unavailable" : "error" })
      })
      .catch(() => {
        if (!cancelled) setLoad({ state: "error" })
      })
    return () => {
      cancelled = true
    }
  }, [reloadTick])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    setError(null)
    setNotice(null)
    if (!email.trim()) return setError(M.enterEmail)
    const value = Number(amount.replace(/,/g, ""))
    if (!amount.trim() || !Number.isInteger(value) || value < 1 || (kind === "pct" && value > 100)) {
      return setError(M.enterDiscount)
    }

    setSaving(true)
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          label,
          discountPct: kind === "pct" ? value : null,
          discountNgn: kind === "ngn" ? value : null,
          allowCollect,
          expiresOn,
        }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.code) {
        setNotice({ kind: "ok", message: M.newCodeMade(String(json.code)) })
        setEmail("")
        setLabel("")
        setAmount("")
        setExpiresOn("")
        reload()
      } else {
        setError(json?.error ?? M.saveFailed)
      }
    } catch {
      setError(M.saveFailed)
    }
    setSaving(false)
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(code)
      if (copyTimer.current) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(null), 1800)
    } catch {
      /* the code is on screen to select */
    }
  }

  async function turnOff(code: string) {
    if (!window.confirm(M.turnOffConfirm)) return
    setTurningOff(code)
    setNotice(null)
    try {
      const res = await fetch(ENDPOINT, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.turnedOff) {
        setNotice({
          kind: "ok",
          message: json.claimedOrderReference ? M.turnOffStillHasDiscount(String(json.claimedOrderReference)) : M.turnedOffDone,
        })
      } else {
        setNotice({ kind: "error", message: json?.error ?? M.saveFailed })
      }
    } catch {
      setNotice({ kind: "error", message: M.saveFailed })
    }
    setTurningOff(null)
    reload()
  }

  const canShare = Boolean(getWhatsAppNumber())

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <h1 className="font-serif text-2xl font-medium">{M.pageTitle}</h1>
      </div>

      <div className="admin-page-body max-w-3xl space-y-6">
        {load.state === "unavailable" ? (
          <p role="status" className="border border-border p-5 text-sm font-light text-muted-foreground">
            {M.unavailable}
          </p>
        ) : (
          <>
            <form onSubmit={onSubmit} noValidate className="space-y-4 border border-border p-5" aria-label={M.newCode}>
              <h2 className="text-xs font-medium uppercase tracking-[0.15em]">{M.newCode}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={M.personEmail}>
                  <input type="email" value={email} onChange={e => setEmail(e.target.value)} className={inputClass} />
                </Field>
                <Field label={M.label}>
                  <input value={label} onChange={e => setLabel(e.target.value)} className={inputClass} />
                </Field>
              </div>
              <fieldset className="space-y-3">
                <legend className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">
                  {M.discount}
                </legend>
                <div role="radiogroup" aria-label={M.discount} className="flex flex-wrap gap-2">
                  {(
                    [
                      ["pct", M.discountPercent],
                      ["ngn", M.discountNaira],
                    ] as const
                  ).map(([value, text]) => (
                    <label
                      key={value}
                      className={cn(
                        "flex cursor-pointer items-center gap-2 border px-4 py-2 text-sm font-light",
                        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                        kind === value ? "border-foreground bg-foreground text-background" : "border-border",
                      )}
                    >
                      <input
                        type="radio"
                        name="discount-kind"
                        value={value}
                        checked={kind === value}
                        onChange={() => {
                          setKind(value)
                          setError(null)
                        }}
                        className="sr-only"
                      />
                      {text}
                    </label>
                  ))}
                </div>
                <Field label={kind === "pct" ? M.percentField : M.nairaField}>
                  <input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} className={inputClass} />
                </Field>
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={M.expiry}>
                  <input type="date" value={expiresOn} onChange={e => setExpiresOn(e.target.value)} className={inputClass} />
                </Field>
                <label className="flex items-center gap-2 self-end pb-3 text-sm font-light">
                  <input type="checkbox" checked={allowCollect} onChange={e => setAllowCollect(e.target.checked)} />
                  {M.canCollect}
                </label>
              </div>
              {error && (
                <p role="alert" className="text-sm font-light text-destructive">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={saving}
                className="border border-foreground bg-foreground px-5 py-2.5 text-xs font-light uppercase tracking-[0.15em] text-background transition-colors hover:bg-foreground/90 disabled:opacity-50"
              >
                {saving ? M.making : M.makeCode}
              </button>
            </form>

            {notice && (
              <p
                role={notice.kind === "error" ? "alert" : "status"}
                className={cn(
                  "border px-4 py-3 text-sm",
                  notice.kind === "error" ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-success/30 bg-success/5 text-success",
                )}
              >
                {notice.message}
              </p>
            )}

            {load.state === "loading" && <p className="text-sm font-light text-muted-foreground">{M.loading}</p>}
            {load.state === "error" && (
              <p role="alert" className="text-sm font-light text-destructive">
                {M.loadFailed}
              </p>
            )}
            {load.state === "ready" && load.codes.length === 0 && (
              <p className="text-sm font-light text-muted-foreground">{M.noCodes}</p>
            )}
            {load.state === "ready" && load.codes.length > 0 && (
              <ul aria-label={M.pageTitle} className="space-y-3">
                {load.codes.map(row => {
                  const turnOffable = row.status === "ok" || row.status === "claimed"
                  const sharable = row.status === "ok" && canShare
                  return (
                    <li key={row.code} className="space-y-2 border border-border p-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-mono text-sm font-medium">{row.code}</p>
                        <p className="text-[11px] font-medium uppercase tracking-[0.12em]">
                          {privateCodeAdminLabel(row.status, row)}
                        </p>
                      </div>
                      <p className="text-sm font-light">
                        {row.label ? `${row.label} · ` : ""}
                        <span className="text-muted-foreground">{row.assigned_email}</span>
                      </p>
                      <p className="text-xs font-light text-muted-foreground">
                        {[
                          privateCodeDiscountLabel(row),
                          row.allow_collect ? M.collectYes : M.collectNo,
                          row.expires_at ? M.expiresOn(formatDay(row.expires_at)) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void copy(row.code)}
                          aria-label={`${M.copy} ${row.code}`}
                          className="border border-border px-3 py-1.5 text-[11px] font-light uppercase tracking-[0.12em] hover:border-foreground"
                        >
                          {copied === row.code ? M.copied : M.copy}
                        </button>
                        {sharable && (
                          <a
                            href={`https://wa.me/?text=${encodeURIComponent(M.shareText(row.code))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`${M.shareOnWhatsApp}: ${row.code}`}
                            className="border border-border px-3 py-1.5 text-[11px] font-light uppercase tracking-[0.12em] hover:border-foreground"
                          >
                            {M.shareOnWhatsApp}
                          </a>
                        )}
                        {turnOffable && (
                          <button
                            type="button"
                            disabled={turningOff === row.code}
                            onClick={() => void turnOff(row.code)}
                            aria-label={`${M.turnOff} ${row.code}`}
                            className="border border-border px-3 py-1.5 text-[11px] font-light uppercase tracking-[0.12em] hover:border-destructive hover:text-destructive disabled:opacity-50"
                          >
                            {M.turnOff}
                          </button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  )
}
