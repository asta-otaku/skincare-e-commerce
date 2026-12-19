import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { NEWSLETTER_PROMO_CODE } from "@/lib/email/client"
import { createUnsubscribeToken } from "@/lib/newsletter/tokens"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import {
  errorResponse,
  forbiddenOrigin,
  isSameOriginRequest,
  jsonError,
  readJsonObject,
} from "@/lib/api-guard"

/**
 * GET: is the signed-in account's own email on the active list? The settings toggle shows this,
 * not the flag stored on the profile (accounts older than 038 have newsletter:true stored
 * whether or not they ever joined).
 */
export async function GET(request: Request) {
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`newsletter-prefs-read:${ip}`, 60, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const supabase = await createClient("customer")
    if (!supabase) return jsonError("Auth not configured.", 503)

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user?.email) return jsonError("Sign in required.", 401)

    const db = createAdminClient()
    if (!db) return jsonError("Newsletter settings are temporarily unavailable.", 503)

    const { data, error } = await db
      .from("newsletter_active_subscribers")
      .select("id")
      .eq("email", user.email.trim().toLowerCase())
      .maybeSingle()
    if (error) {
      console.error("[newsletter/prefs] read:", error.message)
      return jsonError("Could not read your preference.", 500)
    }
    return NextResponse.json({ subscribed: Boolean(data) }, { headers: { "Cache-Control": "no-store" } })
  } catch (err) {
    return errorResponse("newsletter/prefs", err, "Could not read your preference.")
  }
}

/**
 * Sync account newsletter preference ↔ newsletter_subscribers.
 * Opting out keeps the row and sets unsubscribed_at (so the welcome code is not given twice);
 * opting in clears it, or adds the row.
 */
export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request)) return forbiddenOrigin()

    const ip = clientIp(request)
    const limited = await rateLimit(`newsletter-prefs:${ip}`, 20, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const body = await readJsonObject(request, 1_000)
    const subscribed = Boolean(body.newsletter)

    const supabase = await createClient("customer")
    if (!supabase) {
      return jsonError("Auth not configured.", 503)
    }

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user?.email) {
      return jsonError("Sign in required.", 401)
    }

    const email = user.email.trim().toLowerCase()
    // Service role only (the table has no public insert policy, 038): no fallback to the user's client.
    const db = createAdminClient()
    if (!db) return jsonError("Newsletter settings are temporarily unavailable.", 503)

    if (subscribed) {
      const { error } = await db.from("newsletter_subscribers").insert({
        email,
        source: "account",
        discount_code: NEWSLETTER_PROMO_CODE,
        unsubscribe_token: createUnsubscribeToken(),
      })
      if (error && error.code !== "23505") {
        console.error("[newsletter/prefs] insert:", error.message)
        return jsonError("Could not update your preference.", 500)
      }
      if (error) {
        const { error: resubError } = await db
          .from("newsletter_subscribers")
          .update({ unsubscribed_at: null })
          .eq("email", email)
          .not("unsubscribed_at", "is", null)
        if (resubError) {
          console.error("[newsletter/prefs] resubscribe:", resubError.message)
          return jsonError("Could not update your preference.", 500)
        }
      }
    } else {
      const { error } = await db
        .from("newsletter_subscribers")
        .update({ unsubscribed_at: new Date().toISOString() })
        .eq("email", email)
        .is("unsubscribed_at", null)
      if (error) {
        console.error("[newsletter/prefs] unsubscribe:", error.message)
        return jsonError("Could not update your preference.", 500)
      }
    }

    return NextResponse.json({ ok: true, subscribed })
  } catch (err) {
    return errorResponse("newsletter/prefs", err, "Sync failed.")
  }
}
