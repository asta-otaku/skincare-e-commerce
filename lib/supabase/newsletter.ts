/**
 * Admin newsletter reads from the browser (owner only by RLS, migration 038).
 * Writes and sends go through /api/admin/newsletter/*.
 */
import { createAdminBrowserClient } from "@/lib/supabase/client"

export type CampaignRow = {
  id: string
  subject: string
  preheader: string
  content: unknown
  status: "draft" | "sending" | "sent"
  sent_count: number
  failed_count: number
  created_at: string
  sent_at: string | null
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
  return (data ?? []) as CampaignRow[]
}

/** Exact number of people who would get an email sent now. */
export async function getActiveSubscriberCount(): Promise<number> {
  const supabase = createAdminBrowserClient()
  if (!supabase) return 0
  const { count, error } = await supabase
    .from("newsletter_active_subscribers")
    .select("id", { count: "exact", head: true })
  if (error) console.error("[newsletter] active count:", error.message)
  return count ?? 0
}
