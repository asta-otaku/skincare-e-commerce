import { NextResponse } from "next/server"
import { getLocalStations } from "@/lib/gig/stations"
import { isGigConfigured, GigApiError, gigBaseUrl } from "@/lib/gig/client"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { jsonError } from "@/lib/api-guard"

/**
 * Nigerian states GIG serves, derived from the stations list, for the checkout
 * state dropdown. Each entry: { stateId, stateName }. Oyo is included (manual zone).
 */
export async function GET(request: Request) {
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`shipping-states:${ip}`, 30, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    if (!isGigConfigured()) return jsonError("Delivery options are unavailable.", 503)

    const stations = await getLocalStations()
    const byId = new Map<number, string>()
    for (const s of stations) {
      if (s.StateId && s.StateName && !byId.has(s.StateId)) byId.set(s.StateId, s.StateName)
    }
    const states = [...byId.entries()]
      .map(([stateId, stateName]) => ({ stateId, stateName }))
      .sort((a, b) => a.stateName.localeCompare(b.stateName))

    return NextResponse.json({ states })
  } catch (err) {
    const detail = err instanceof GigApiError ? `${err.status} ${err.message}` : err instanceof Error ? err.message : String(err)
    console.error(`[shipping/states] host=${gigBaseUrl()} error: ${detail}`)
    return jsonError("Could not load states. Please try again.", 502)
  }
}
