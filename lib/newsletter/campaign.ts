/**
 * Newsletter campaigns, server only: input checks and the batch sender.
 * The owner's page calls POST /api/admin/newsletter/send once per batch and waits for the
 * answer before sending the next, so Resend is never asked for more than one batch at a time.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { ValidationError, stringField } from "@/lib/api-guard"
import { emailFrom, getResend } from "@/lib/email/client"
import { buildCampaignMessage, readContent, type CampaignDraft } from "./render"
import { ADMIN_WORDS, SKIPPED_UNSUBSCRIBED_ERROR } from "./words"

/** Resend's batch endpoint takes at most 100 emails per call. */
export const BATCH_SIZE = 100
/** A claimed address still "sending" after this long (crash, closed tab) is picked up again. */
export const STALE_SENDING_MINUTES = 10

export type CampaignProgress = {
  status: "draft" | "sending" | "sent"
  sent: number
  failed: number
  remaining: number
}

export type BatchResult =
  | { ok: true; progress: CampaignProgress; notice?: string }
  | { ok: false; status: number; message: string }

const IMAGE_PATH = "/storage/v1/object/public/product-images/"

/** https address, or a path on the shop when `allowPath`. "" means not given. */
function checkedLink(value: string, label: string, allowPath: boolean): string {
  if (!value) return ""
  if (allowPath && value.startsWith("/") && !value.startsWith("//")) return value
  try {
    if (new URL(value).protocol === "https:") return value
  } catch {}
  throw new ValidationError(`${label} must be a web address starting with https://.`)
}

/** Only images from the product images bucket of this store's Supabase project. */
function checkedImage(value: string): string {
  if (!value) return ""
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  try {
    const url = new URL(value)
    if (base && url.origin === new URL(base).origin && url.pathname.startsWith(IMAGE_PATH)) return value
  } catch {}
  throw new ValidationError("Image must come from the product images upload.")
}

/** Reads and checks what the owner typed. Throws ValidationError with a sentence to show. */
export function parseCampaignInput(body: Record<string, unknown>): CampaignDraft {
  const subject = stringField(body, "subject", 150, "Subject")
  const title = stringField(body, "title", 120, "Title")
  const message = stringField(body, "body", 6_000, "Message")
  if (!subject) throw new ValidationError("Subject is required.")
  if (!title) throw new ValidationError("Title is required.")
  if (!message) throw new ValidationError("Message is required.")

  const buttonLabel = stringField(body, "buttonLabel", 40, "Button text")
  const buttonUrl = checkedLink(stringField(body, "buttonUrl", 500, "Button link"), "Button link", true)
  if (Boolean(buttonLabel) !== Boolean(buttonUrl)) {
    throw new ValidationError("A button needs both its text and its link.")
  }

  return {
    subject,
    preheader: stringField(body, "preheader", 200, "Preview line"),
    content: {
      eyebrow: stringField(body, "eyebrow", 60, "Small heading"),
      title,
      body: message,
      buttonLabel,
      buttonUrl,
      imageUrl: checkedImage(stringField(body, "imageUrl", 500, "Image")),
    },
  }
}

function asProgress(raw: unknown): CampaignProgress | null {
  if (!raw || typeof raw !== "object") return null
  const o = raw as Record<string, unknown>
  if (o.status !== "draft" && o.status !== "sending" && o.status !== "sent") return null
  return {
    status: o.status,
    sent: Number(o.sent) || 0,
    failed: Number(o.failed) || 0,
    remaining: Number(o.remaining) || 0,
  }
}

export async function getProgress(db: SupabaseClient, campaignId: string): Promise<CampaignProgress | null> {
  const { data, error } = await db.rpc("newsletter_campaign_progress", { p_campaign: campaignId })
  if (error) {
    console.error("[newsletter] progress:", error.message)
    return null
  }
  return asProgress(data)
}

export async function countActiveSubscribers(db: SupabaseClient): Promise<number | null> {
  const { count, error } = await db
    .from("newsletter_active_subscribers")
    .select("id", { count: "exact", head: true })
  if (error) {
    console.error("[newsletter] active count:", error.message)
    return null
  }
  return count ?? 0
}

type SendResult = { email: string; ok: boolean; resend_id?: string; error?: string }

/**
 * The answer when Resend gave none: the batch is held. "Resume carries on with the other addresses" is
 * said only when the held batch is the only one "sending" and addresses remain beyond it (they can be
 * claimed now). Any other held batch, or progress that can't be read, gets the advice that is true either way.
 */
async function noAnswer(db: SupabaseClient, campaignId: string, heldCount: number): Promise<BatchResult> {
  let othersRemain = false
  const progress = await getProgress(db, campaignId)
  if (progress && progress.remaining > heldCount) {
    const { count, error } = await db
      .from("newsletter_sends")
      .select("email", { count: "exact", head: true })
      .eq("campaign_id", campaignId)
      .eq("status", "sending")
    if (error) console.error("[newsletter] sending count:", error.message)
    othersRemain = !error && count === heldCount
  }
  return { ok: false, status: 502, message: ADMIN_WORDS.noAnswer(STALE_SENDING_MINUTES, othersRemain) }
}

async function finish(db: SupabaseClient, campaignId: string, results: SendResult[]): Promise<BatchResult> {
  const { data, error } = await db.rpc("newsletter_finish_batch", {
    p_campaign: campaignId,
    p_results: results,
  })
  const progress = asProgress(data)
  if (error || !progress) {
    console.error("[newsletter] finish batch:", error?.message)
    return { ok: false, status: 500, message: ADMIN_WORDS.notRecorded(STALE_SENDING_MINUTES) }
  }
  return { ok: true, progress }
}

/**
 * Sends at most BATCH_SIZE emails for one campaign and records the result.
 * A draft only starts when `confirm` is exactly the confirmation word; a campaign that is
 * already sending just carries on (Resume).
 */
export async function sendCampaignBatch(
  db: SupabaseClient,
  campaignId: string,
  confirm: string,
): Promise<BatchResult> {
  const resend = getResend()
  if (!resend) return { ok: false, status: 503, message: "Email sending isn't set up." }

  const { data: campaign, error: loadError } = await db
    .from("newsletter_campaigns")
    .select("id, subject, preheader, content, status")
    .eq("id", campaignId)
    .maybeSingle()
  if (loadError) {
    console.error("[newsletter] load campaign:", loadError.message)
    return { ok: false, status: 500, message: "Could not load the email." }
  }
  if (!campaign) return { ok: false, status: 404, message: "Email not found." }

  if (campaign.status === "draft") {
    if (confirm !== ADMIN_WORDS.confirmWord) {
      return { ok: false, status: 400, message: `Type ${ADMIN_WORDS.confirmWord} to confirm.` }
    }
    const active = await countActiveSubscribers(db)
    if (active === null) return { ok: false, status: 500, message: "Could not count subscribers." }
    if (active === 0) return { ok: false, status: 400, message: ADMIN_WORDS.nothingToSend }
    // Compare-and-set: two tabs cannot both start the send.
    const { error } = await db
      .from("newsletter_campaigns")
      .update({ status: "sending" })
      .eq("id", campaignId)
      .eq("status", "draft")
    if (error) {
      console.error("[newsletter] start send:", error.message)
      return { ok: false, status: 500, message: "Could not start the send." }
    }
  } else if (campaign.status === "sent") {
    const progress = await getProgress(db, campaignId)
    return progress
      ? { ok: true, progress }
      : { ok: false, status: 500, message: "Could not read the send progress." }
  }

  const { data: claimed, error: claimError } = await db.rpc("newsletter_claim_batch", {
    p_campaign: campaignId,
    p_size: BATCH_SIZE,
    p_stale_minutes: STALE_SENDING_MINUTES,
  })
  if (claimError) {
    console.error("[newsletter] claim batch:", claimError.message)
    return { ok: false, status: 500, message: "Could not start this batch." }
  }

  const rows = (claimed ?? []) as { email: string; unsubscribe_token: string | null; batch_key: string }[]
  const batchKey = rows[0]?.batch_key
  const results: SendResult[] = []
  // A null token means the address is no longer active (it unsubscribed since it was claimed).
  const toSend = rows.filter(r => {
    if (r.unsubscribe_token) return true
    results.push({ email: r.email, ok: false, error: SKIPPED_UNSUBSCRIBED_ERROR })
    return false
  })

  if (toSend.length > 0) {
    const draft: CampaignDraft = {
      subject: campaign.subject,
      preheader: campaign.preheader ?? "",
      content: readContent(campaign.content),
    }
    const from = emailFrom()
    const payload = toSend.map(r => ({ from, ...buildCampaignMessage(draft, r.email, r.unsubscribe_token as string) }))

    // One key per claimed batch: a retry of the same batch carries the same key.
    let response
    try {
      response = await resend.batch.send(payload, {
        idempotencyKey: `${campaignId}:${batchKey}`,
        batchValidation: "permissive",
      })
    } catch (err) {
      console.error("[newsletter] batch send threw:", err)
      return noAnswer(db, campaignId, rows.length)
    }

    if (response.error || !response.data) {
      const name = String(response.error?.name ?? "")
      const statusCode = response.error?.statusCode
      console.error("[newsletter] batch send failed:", name, statusCode, response.error?.message)

      if (name === "concurrent_idempotent_requests") {
        return { ok: false, status: 409, message: ADMIN_WORDS.busy }
      }
      if (name === "invalid_idempotent_request") {
        // The key was used before with different content (an address left the list between
        // two tries), so the first try was probably accepted. Do not send again: record the
        // batch as not confirmed so it shows in the failed count.
        for (const r of toSend) {
          results.push({ email: r.email, ok: false, error: "Not confirmed: the first try may have gone out." })
        }
        return finish(db, campaignId, results)
      }
      if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
        // A 4xx answer is a definite refusal: nothing was sent. Give the rows back so the next
        // call claims them again under a new key.
        const { error } = await db.rpc("newsletter_release_batch", {
          p_campaign: campaignId,
          p_batch_key: batchKey,
        })
        if (error) {
          // Still held as "sending": it is retried after the stale window, not by pressing Resume now.
          console.error("[newsletter] release batch:", error.message)
          return { ok: false, status: 502, message: ADMIN_WORDS.notRecorded(STALE_SENDING_MINUTES) }
        }
        return { ok: false, status: 502, message: ADMIN_WORDS.refused }
      }
      // No answer, or a server error: the batch may or may not have gone out. The rows stay
      // "sending" and are retried with the same key after STALE_SENDING_MINUTES.
      return noAnswer(db, campaignId, rows.length)
    }

    const failedAt = new Map<number, string>()
    for (const e of response.data.errors ?? []) failedAt.set(e.index, e.message)
    const ids = response.data.data ?? []
    let next = 0
    toSend.forEach((r, i) => {
      const reason = failedAt.get(i)
      if (reason !== undefined) results.push({ email: r.email, ok: false, error: reason })
      else results.push({ email: r.email, ok: true, resend_id: ids[next++]?.id })
    })
  }

  const done = await finish(db, campaignId, results)
  // Nothing claimed but addresses remain: the rest of the list is in a batch held for the stale window.
  if (done.ok && rows.length === 0 && done.progress.status === "sending" && done.progress.remaining > 0) {
    return {
      ...done,
      notice: ADMIN_WORDS.held(done.progress.remaining, STALE_SENDING_MINUTES),
    }
  }
  return done
}
