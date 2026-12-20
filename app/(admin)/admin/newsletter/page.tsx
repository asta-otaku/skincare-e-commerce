"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ImagePlus, Mail, Plus, RefreshCw, X } from "lucide-react"
import { countSkipped, getActiveSubscriberCount, listCampaigns, type CampaignRow } from "@/lib/supabase/newsletter"
import { uploadProductImage } from "@/lib/supabase/storage"
import { EMPTY_CONTENT, readContent, renderCampaignHtml, type CampaignDraft } from "@/lib/newsletter/render"
import { ADMIN_WORDS } from "@/lib/newsletter/words"
import { cn } from "@/lib/utils"

const inputClass =
  "w-full border border-border bg-background px-4 py-3 text-sm font-light outline-none focus:border-foreground disabled:opacity-60"
const buttonClass =
  "inline-flex items-center justify-center gap-2 border border-border px-4 py-2.5 text-xs uppercase tracking-[0.15em] hover:border-foreground disabled:opacity-50"
const primaryClass =
  "inline-flex items-center justify-center gap-2 bg-foreground px-5 py-2.5 text-xs font-medium uppercase tracking-[0.15em] text-background hover:bg-gold hover:text-gold-foreground disabled:opacity-50"

type Progress = { status: "draft" | "sending" | "sent"; sent: number; failed: number; remaining: number }
type Notice = { kind: "info" | "error"; text: string }

const EMPTY_DRAFT: CampaignDraft = { subject: "", preheader: "", content: { ...EMPTY_CONTENT } }

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("en-NG", { month: "short", day: "numeric", year: "numeric" })
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: res.ok, data }
  } catch {
    return { ok: false, data: { error: "Could not reach the server" } }
  }
}

const errorText = (data: Record<string, unknown>, fallback: string) =>
  typeof data.error === "string" ? data.error : fallback

export default function AdminNewsletterPage() {
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([])
  const [loading, setLoading] = useState(true)
  // undefined: still counting; null: the count failed.
  const [active, setActive] = useState<number | null | undefined>(undefined)
  const [editing, setEditing] = useState<CampaignRow | "new" | null>(null)

  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [rows, count] = await Promise.all([listCampaigns(), getActiveSubscriberCount()])
      if (cancelled) return
      setCampaigns(rows)
      setActive(count)
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [reload])

  const refresh = () => {
    setLoading(true)
    setReload(n => n + 1)
  }

  if (editing) {
    return (
      <Composer
        key={editing === "new" ? "new" : editing.id}
        campaign={editing === "new" ? null : editing}
        active={active}
        onClose={() => {
          setEditing(null)
          refresh()
        }}
      />
    )
  }

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.25em] text-gold">{ADMIN_WORDS.nav}</p>
          <h1 className="mt-1 font-serif text-xl font-medium sm:text-2xl">{ADMIN_WORDS.nav}</h1>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <button type="button" onClick={refresh} className={buttonClass}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} /> Refresh
          </button>
          <button type="button" onClick={() => setEditing("new")} className={primaryClass}>
            <Plus className="size-3.5" /> {ADMIN_WORDS.newEmail}
          </button>
        </div>
      </div>

      <div className="admin-page-body">
        {loading ? (
          <div className="h-48 animate-pulse bg-muted/30" />
        ) : campaigns.length === 0 ? (
          <div className="admin-table-panel border border-dashed border-border py-16 text-center text-sm font-light text-muted-foreground">
            {ADMIN_WORDS.emptyHistory}
          </div>
        ) : (
          <ul className="admin-table-panel space-y-3">
            {campaigns.map(c => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setEditing(c)}
                  className="flex w-full flex-wrap items-baseline justify-between gap-2 border border-border p-5 text-left hover:border-foreground"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{c.subject}</span>
                    <span className="mt-1 block text-xs font-light text-muted-foreground">
                      {c.status === "sent" && c.sent_at ? formatDate(c.sent_at) : formatDate(c.created_at)}
                      {c.status === "sent" && ` · ${ADMIN_WORDS.sent(c.sent_count)}`}
                      {c.failed_count > (c.skipped_count ?? 0) && ` · ${ADMIN_WORDS.failed(c.failed_count - (c.skipped_count ?? 0))}`}
                      {(c.skipped_count ?? 0) > 0 && ` · ${ADMIN_WORDS.skipped(c.skipped_count ?? 0)}`}
                    </span>
                  </span>
                  <span className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">{ADMIN_WORDS.status[c.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function Composer({
  campaign,
  active,
  onClose,
}: {
  campaign: CampaignRow | null
  active: number | null | undefined
  onClose: () => void
}) {
  const [id, setId] = useState<string | null>(campaign?.id ?? null)
  const [draft, setDraft] = useState<CampaignDraft>(
    campaign
      ? { subject: campaign.subject, preheader: campaign.preheader, content: readContent(campaign.content) }
      : EMPTY_DRAFT,
  )
  const [status, setStatus] = useState<CampaignRow["status"]>(campaign?.status ?? "draft")
  const [progress, setProgress] = useState<Progress | null>(
    campaign?.status === "sent"
      ? { status: "sent", sent: campaign.sent_count, failed: campaign.failed_count, remaining: 0 }
      : null,
  )
  // Part of progress.failed: addresses that unsubscribed after the send started (null: not known, so no split).
  const [skippedCount, setSkipped] = useState<number | null>(campaign ? campaign.skipped_count : 0)
  const skipped = skippedCount ?? 0
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<"save" | "test" | "upload" | null>(null)
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState("")

  const locked = status !== "draft"
  const setContent = (patch: Partial<CampaignDraft["content"]>) =>
    setDraft(d => ({ ...d, content: { ...d.content, ...patch } }))
  const previewHtml = useMemo(() => renderCampaignHtml(draft, "#"), [draft])

  // A send that was started and not finished: ask the server how many are left.
  useEffect(() => {
    if (!campaign || campaign.status !== "sending") return
    let cancelled = false
    ;(async () => {
      const res = await fetch(`/api/admin/newsletter/progress?id=${campaign.id}`).catch(() => null)
      const data = res && res.ok ? ((await res.json().catch(() => null)) as { progress?: Progress } | null) : null
      if (!cancelled && data?.progress) setProgress(data.progress)
      const skippedNow = await countSkipped(campaign.id)
      if (!cancelled) setSkipped(skippedNow)
    })()
    return () => {
      cancelled = true
    }
  }, [campaign])

  const payload = () => ({ id: id ?? undefined, ...draft, ...draft.content, content: undefined })

  async function save(): Promise<string | null> {
    setBusy("save")
    setNotice(null)
    const r = await postJson("/api/admin/newsletter/draft", payload())
    setBusy(null)
    if (!r.ok || typeof r.data.id !== "string") {
      setNotice({ kind: "error", text: errorText(r.data, "Could not save the draft.") })
      return null
    }
    setId(r.data.id)
    setNotice({ kind: "info", text: ADMIN_WORDS.draftSaved })
    return r.data.id
  }

  async function sendTest() {
    setBusy("test")
    setNotice(null)
    const r = await postJson("/api/admin/newsletter/test", payload())
    setBusy(null)
    if (r.ok && typeof r.data.to === "string") {
      setNotice({ kind: "info", text: ADMIN_WORDS.testSent(r.data.to) })
    } else {
      const reason = errorText(r.data, "the email service refused it").replace(/\.$/, "")
      setNotice({ kind: "error", text: ADMIN_WORDS.testFailed(reason) })
    }
  }

  async function askToSend() {
    if (active === undefined) return
    if (active === null) {
      setNotice({ kind: "error", text: ADMIN_WORDS.countFailed })
      return
    }
    if (active === 0) {
      setNotice({ kind: "error", text: ADMIN_WORDS.nothingToSend })
      return
    }
    // What is sent is what was saved, so save the form first.
    if (!(await save())) return
    setNotice(null)
    setTyped("")
    setConfirming(true)
  }

  async function run(campaignId: string, confirm: string) {
    setSending(true)
    setNotice(null)
    let word = confirm
    let lastDone = -1
    let finished = false
    while (!finished) {
      const r = await postJson("/api/admin/newsletter/send", { campaignId, confirm: word })
      word = ""
      if (!r.ok) {
        setNotice({ kind: "error", text: errorText(r.data, "Could not send this batch.") })
        const p = await fetch(`/api/admin/newsletter/progress?id=${campaignId}`).catch(() => null)
        const d = p && p.ok ? ((await p.json().catch(() => null)) as { progress?: Progress } | null) : null
        if (d?.progress) {
          setProgress(d.progress)
          setStatus(d.progress.status)
          setSkipped(await countSkipped(campaignId))
        }
        break
      }
      const next = r.data.progress as Progress
      setProgress(next)
      setStatus(next.status)
      setSkipped(await countSkipped(campaignId))
      const held = typeof r.data.notice === "string" ? r.data.notice : null
      if (held) setNotice({ kind: "info", text: held })
      const done = next.sent + next.failed
      // Stop when finished, when the rest is held, or when nothing moved this time.
      finished = next.status === "sent" || next.remaining === 0 || held !== null || done === lastDone
      lastDone = done
    }
    setSending(false)
  }

  async function confirmSend() {
    if (typed !== ADMIN_WORDS.confirmWord || !id) return
    setConfirming(false)
    await run(id, typed)
  }

  const done = progress ? progress.sent + progress.failed : 0
  const paused = status === "sending" && !sending && progress !== null

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.25em] text-gold">{ADMIN_WORDS.nav}</p>
          <h1 className="mt-1 font-serif text-xl font-medium sm:text-2xl">{draft.subject || ADMIN_WORDS.newEmail}</h1>
        </div>
        <button type="button" onClick={onClose} disabled={sending} className={buttonClass}>
          <X className="size-3.5" /> {ADMIN_WORDS.nav}
        </button>
      </div>

      <div className="admin-page-body grid gap-8 lg:grid-cols-2">
        <form
          onSubmit={e => {
            e.preventDefault()
            void save()
          }}
          className="space-y-4"
        >
          <fieldset disabled={locked || sending} className="space-y-4">
            <Field label={ADMIN_WORDS.subject}>
              <input className={inputClass} maxLength={150} value={draft.subject} onChange={e => setDraft(d => ({ ...d, subject: e.target.value }))} />
            </Field>
            <Field label={ADMIN_WORDS.preheader}>
              <input className={inputClass} maxLength={200} value={draft.preheader} onChange={e => setDraft(d => ({ ...d, preheader: e.target.value }))} />
            </Field>
            <Field label={ADMIN_WORDS.eyebrow}>
              <input className={inputClass} maxLength={60} value={draft.content.eyebrow} onChange={e => setContent({ eyebrow: e.target.value })} />
            </Field>
            <Field label={ADMIN_WORDS.title}>
              <input className={inputClass} maxLength={120} value={draft.content.title} onChange={e => setContent({ title: e.target.value })} />
            </Field>
            <Field label={ADMIN_WORDS.body}>
              <textarea className={cn(inputClass, "min-h-40")} maxLength={6000} value={draft.content.body} onChange={e => setContent({ body: e.target.value })} />
            </Field>
            <Field label={ADMIN_WORDS.buttonLabel}>
              <input className={inputClass} maxLength={40} value={draft.content.buttonLabel} onChange={e => setContent({ buttonLabel: e.target.value })} />
            </Field>
            <Field label={ADMIN_WORDS.buttonUrl}>
              <input className={inputClass} maxLength={500} inputMode="url" value={draft.content.buttonUrl} onChange={e => setContent({ buttonUrl: e.target.value })} />
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-light uppercase tracking-[0.15em] text-muted-foreground">{ADMIN_WORDS.image}</span>
              {draft.content.imageUrl ? (
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={draft.content.imageUrl} alt="" className="h-16 w-16 border border-border object-cover" />
                  <button type="button" onClick={() => setContent({ imageUrl: "" })} className={buttonClass}>
                    <X className="size-3.5" /> Remove
                  </button>
                </div>
              ) : (
                <label className={cn(buttonClass, "cursor-pointer self-start")}>
                  <ImagePlus className="size-3.5" /> {busy === "upload" ? "Uploading…" : "Choose image"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                    className="sr-only"
                    onChange={async e => {
                      const file = e.target.files?.[0]
                      e.target.value = ""
                      if (!file) return
                      setBusy("upload")
                      try {
                        setContent({ imageUrl: await uploadProductImage(file, "newsletter") })
                      } catch (err) {
                        setNotice({ kind: "error", text: err instanceof Error ? err.message : "Upload failed." })
                      } finally {
                        setBusy(null)
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </fieldset>

          {notice && (
            <p
              role={notice.kind === "error" ? "alert" : "status"}
              className={cn(
                "border px-4 py-3 text-sm",
                notice.kind === "error" ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-border bg-secondary",
              )}
            >
              {notice.text}
            </p>
          )}

          {progress && (
            <div role="status" className="space-y-2 border border-border p-4 text-sm">
              {sending && <p>{ADMIN_WORDS.sending(done, done + progress.remaining)}</p>}
              {paused && (
                <>
                  <p>{ADMIN_WORDS.paused(progress.remaining)}</p>
                  <button type="button" onClick={() => id && void run(id, "")} className={primaryClass}>
                    {ADMIN_WORDS.resume}
                  </button>
                </>
              )}
              {status === "sent" && <p>{ADMIN_WORDS.sent(progress.sent)}</p>}
              {progress.failed > skipped && (
                <p className="text-destructive">{ADMIN_WORDS.failed(progress.failed - skipped)}</p>
              )}
              {skipped > 0 && <p className="text-muted-foreground">{ADMIN_WORDS.skipped(skipped)}</p>}
            </div>
          )}

          {!locked && (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button type="submit" disabled={busy !== null || sending} className={buttonClass}>
                {ADMIN_WORDS.saveDraft}
              </button>
              <button type="button" onClick={() => void sendTest()} disabled={busy !== null || sending} className={buttonClass}>
                <Mail className="size-3.5" /> {busy === "test" ? "Sending…" : ADMIN_WORDS.sendTest}
              </button>
              <button
                type="button"
                onClick={() => void askToSend()}
                disabled={busy !== null || sending || typeof active !== "number"}
                className={primaryClass}
              >
                {typeof active !== "number" ? ADMIN_WORDS.sendUncounted : ADMIN_WORDS.send(active)}
              </button>
            </div>
          )}
          {!locked && active === undefined && (
            <p role="status" className="text-sm text-muted-foreground">
              {ADMIN_WORDS.counting}
            </p>
          )}
          {!locked && active === null && (
            <p role="alert" className="border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {ADMIN_WORDS.countFailed}
            </p>
          )}

          {confirming && typeof active === "number" && (
            <div role="dialog" aria-modal="false" aria-label={ADMIN_WORDS.confirm(active)} className="space-y-3 border border-foreground p-4">
              <label className="flex flex-col gap-2 text-sm">
                <span>{ADMIN_WORDS.confirm(active)}</span>
                <input
                  className={inputClass}
                  value={typed}
                  onChange={e => setTyped(e.target.value)}
                  autoComplete="off"
                  autoFocus
                />
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={() => void confirmSend()} disabled={typed !== ADMIN_WORDS.confirmWord} className={primaryClass}>
                  {ADMIN_WORDS.send(active)}
                </button>
                <button type="button" onClick={() => setConfirming(false)} className={buttonClass}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </form>

        <EmailPreview html={previewHtml} />
      </div>
    </div>
  )
}

/** Puts `html` into `doc` without reloading it, so the frame keeps its scroll and doesn't flash. */
function showInFrame(doc: Document, html: string) {
  const next = new DOMParser().parseFromString(html, "text/html")
  for (const [from, to] of [[next.documentElement, doc.documentElement], [next.body, doc.body]] as const) {
    for (const a of Array.from(to.attributes)) to.removeAttribute(a.name)
    for (const a of Array.from(from.attributes)) to.setAttribute(a.name, a.value)
  }
  doc.head.innerHTML = next.head.innerHTML
  doc.body.innerHTML = next.body.innerHTML
}

/**
 * The email as it will look. The frame loads once; later edits are swapped into the open
 * document instead of reloading it on every keystroke. Scripts stay off (no allow-scripts):
 * allow-same-origin only lets this page write into the frame.
 */
function EmailPreview({ html }: { html: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const latest = useRef(html)
  const [firstHtml] = useState(html)

  useEffect(() => {
    latest.current = html
    const doc = frameRef.current?.contentDocument
    if (doc?.readyState === "complete" && doc.body) showInFrame(doc, html)
  }, [html])

  return (
    <iframe
      ref={frameRef}
      title="Preview"
      sandbox="allow-same-origin"
      srcDoc={firstHtml}
      onLoad={() => {
        const doc = frameRef.current?.contentDocument
        if (doc?.body && latest.current !== firstHtml) showInFrame(doc, latest.current)
      }}
      className="h-[720px] w-full border border-border bg-white"
    />
  )
}
