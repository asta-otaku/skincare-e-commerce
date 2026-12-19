/**
 * Admin newsletter reads from the browser (owner only by RLS, migration 038).
 * Writes and sends go through /api/admin/newsletter/*.
 */
import { createAdminBrowserClient } from "@/lib/supabase/client"
import { SKIPPED_UNSUBSCRIBED_ERROR } from "@/lib/newsletter/words"

export type CampaignRow = {
  id: string
  subject: string
  preheader: string
  content: unknown
  status: "draft" | "sending" | "sent"
  sent_count: number
  failed_count: number
  /** Part of failed_count: addresses that unsubscribed after the send started. Null when it could not be read. */
  skipped_count: number | null
  created_at: string
  sent_at: string | null
}

/** How many addresses a campaign skipped because they unsubscribed after it started; null when it can't be read. */
export async function countSkipped(campaignId: string): Promise<number | null> {
  const supabase = createAdminBrowserClient()
  if (!supabase) return null
  const { count, error } = await supabase
    .from("newsletter_sends")
    .select("email", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "failed")
    .eq("error", SKIPPED_UNSUBSCRIBED_ERROR)
  if (error) {
    console.error("[newsletter] skipped count:", error.message)
    return null
  }
  return count ?? 0
}

export async function listCampaigns(): Promise<CampaignRow[]> {
  const supabase = createAdminBrowserClient()
  if (!supabase) return []
  const { data, error } = await supabase
    .from("newsletter_campaigns")
    .select("id, subject, preheader, content, status, sent_count, failed_count, created_at, sent_at")
    .order("created_at", { ascending: false })
    .limit(100)
  if (error) {
    console.error("[newsletter] campaigns:", error.message)
    return []
  }
  const rows = (data ?? []) as Omit<CampaignRow, "skipped_count">[]
  return Promise.all(
    rows.map(async r => ({ ...r, skipped_count: r.failed_count > 0 ? await countSkipped(r.id) : 0 })),
  )
}

/** Exact number of people who would get an email sent now; null when it could not be counted. */
export async function getActiveSubscriberCount(): Promise<number | null> {
  const supabase = createAdminBrowserClient()
  if (!supabase) return null
  const { count, error } = await supabase
    .from("newsletter_active_subscribers")
    .select("id", { count: "exact", head: true })
  if (error) {
    console.error("[newsletter] active count:", error.message)
    return null
  }
  return count ?? 0
}
