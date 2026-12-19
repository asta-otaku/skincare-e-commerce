import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { errorResponse, forbiddenOrigin, isSameOriginRequest, jsonError } from "@/lib/api-guard"
import { isUnsubscribeToken, unsubscribePageUrl } from "@/lib/newsletter/tokens"
import { getSiteUrl } from "@/lib/site"

/**
 * GET /api/newsletter/unsubscribe?t=<token>
 * For mail apps that open the List-Unsubscribe address instead of POSTing to it: send the person
 * to the confirm page. Never unsubscribes (link scanners also make GET requests) and never
 * touches the database.
 */
export function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("t")
  const target = isUnsubscribeToken(token) ? unsubscribePageUrl(token) : `${getSiteUrl()}/unsubscribe`
  return NextResponse.redirect(target, 303)
}

/**
 * POST /api/newsletter/unsubscribe?t=<token>
 * From the confirm button on /unsubscribe and from mail apps' one-click unsubscribe
 * (RFC 8058, which POSTs to the List-Unsubscribe address; no Origin header, so it passes the
 * same-origin check). No sign-in. Deliberately no SITE_HOLDING check: leaving the list works
 * in every mode.
 */
export async function POST(request: Request) {
  try {
    if (!isSameOriginRequest(request)) return forbiddenOrigin()

    // Mail providers send one-click requests from shared addresses, so this is generous.
    const limited = await rateLimit(`newsletter-unsub:${clientIp(request)}`, 60, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const token = new URL(request.url).searchParams.get("t")
    if (!isUnsubscribeToken(token)) return jsonError("Invalid link.", 404)

    const db = createAdminClient()
    if (!db) return jsonError("Unsubscribe is temporarily unavailable.", 503)

    const { data, error } = await db.rpc("newsletter_unsubscribe", { p_token: token })
    if (error) {
      console.error("[newsletter/unsubscribe]", error.message)
      return jsonError("Could not unsubscribe. Please try again.", 500)
    }
    if (data !== true) return jsonError("Invalid link.", 404)

    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse("newsletter/unsubscribe", err, "Unsubscribe failed.")
  }
}
