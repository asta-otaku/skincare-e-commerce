import { NextResponse } from "next/server"
import { getGigTerminalOptions, resolveZone } from "@/lib/gig/shipping"
import { isGigConfigured, GigApiError, gigBaseUrl } from "@/lib/gig/client"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { jsonError, readJsonObject } from "@/lib/api-guard"

/**
 * Live delivery options for a destination.
 *
 * Body: { stateId: number, units: number, subtotal: number }
 *   - Oyo (zone "oyo")  -> { zone: "oyo", options: [] }  (handled manually)
 *   - elsewhere         -> { zone: "gig", options: GigDeliveryOption[] }
 *
 * This is a quote for display only. The authoritative fee is recomputed server-side
 * at order creation (/api/orders), so a tampered quote cannot change what is charged.
 */
export async function POST(request: Request) {
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`shipping-quote:${ip}`, 30, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    if (!isGigConfigured()) return jsonError("Delivery pricing is unavailable.", 503)

    const raw = await readJsonObject(request, 8_000)
    const stateId = Math.floor(Number(raw.stateId))
    if (!Number.isFinite(stateId) || stateId <= 0) return jsonError("Select a valid state.", 400)

    const units = Math.min(9999, Math.max(1, Math.floor(Number(raw.units)) || 1))
    const subtotal = Math.max(0, Math.round(Number(raw.subtotal)) || 0)

    if (resolveZone(stateId) === "oyo") {
      return NextResponse.json({ zone: "oyo", options: [] })
    }

    const options = await getGigTerminalOptions(stateId, { units, subtotalNgn: subtotal })
    return NextResponse.json({ zone: "gig", options })
  } catch (err) {
    const detail = err instanceof GigApiError ? `${err.status} ${err.message}` : err instanceof Error ? err.message : String(err)
    console.error(`[shipping/quote] host=${gigBaseUrl()} error: ${detail}`)
    return jsonError("Could not fetch delivery options. Please try again.", 502)
  }
}
