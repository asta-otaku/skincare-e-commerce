/**
 * Admin inbox queries for newsletter, contact, wholesale.
 */
import { createAdminBrowserClient } from "@/lib/supabase/client"

export type NewsletterRow = {
  id: string
  email: string
  source: string
  discount_code: string
  created_at: string
  unsubscribed_at: string | null
}

export type ContactRow = {
  id: string
  name: string
  email: string
  subject: string
  message: string
  created_at: string
}

export type WholesaleRow = {
  id: string
  name: string
  business: string
  email: string
  phone: string
  type: string
  volume: string
  message: string
  created_at: string
}

export async function getInboxData(): Promise<{
  newsletter: NewsletterRow[]
  /** Exact number of people who will get the next campaign (the list below shows the latest 100). */
  newsletterActive: number
  newsletterUnsubscribed: number
  contact: ContactRow[]
  wholesale: WholesaleRow[]
}> {
  const supabase = createAdminBrowserClient()
  if (!supabase) {
    return { newsletter: [], newsletterActive: 0, newsletterUnsubscribed: 0, contact: [], wholesale: [] }
  }

  const [n, active, total, c, w] = await Promise.all([
    supabase
      .from("newsletter_subscribers")
      .select("id, email, source, discount_code, created_at, unsubscribed_at")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("newsletter_active_subscribers").select("id", { count: "exact", head: true }),
    supabase.from("newsletter_subscribers").select("id", { count: "exact", head: true }),
    supabase
      .from("contact_submissions")
      .select("id, name, email, subject, message, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("wholesale_enquiries")
      .select("id, name, business, email, phone, type, volume, message, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
  ])

  if (n.error) console.error("[inbox] newsletter:", n.error.message)
  if (active.error) console.error("[inbox] newsletter active:", active.error.message)
  if (total.error) console.error("[inbox] newsletter total:", total.error.message)
  if (c.error) console.error("[inbox] contact:", c.error.message)
  if (w.error) console.error("[inbox] wholesale:", w.error.message)

  return {
    newsletter: (n.data ?? []) as NewsletterRow[],
    newsletterActive: active.count ?? 0,
    newsletterUnsubscribed: Math.max(0, (total.count ?? 0) - (active.count ?? 0)),
    contact: (c.data ?? []) as ContactRow[],
    wholesale: (w.data ?? []) as WholesaleRow[],
  }
}
