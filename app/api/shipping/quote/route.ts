import { NextResponse } from "next/server"
import { getGigTerminalOptions } from "@/lib/gig/shipping"
import { isGigConfigured, GigApiError, gigBaseUrl } from "@/lib/gig/client"
import { resolveDeliveryZone, gigStateIdByName, deliveryConfig } from "@/lib/delivery/zones"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { jsonError, readJsonObject } from "@/lib/api-guard"

/**
 * Live delivery options for a destination (country/state/city).
 *
 *   - gig          -> { zone:"gig", options: GigDeliveryOption[] }
 *   - ibadan_flat  -> { zone:"ibadan_flat", feeNgn }
 *   - oyo_manual   -> { zone:"oyo_manual" }        (no fee; admin follows up)
 *   - manual       -> { zone:"manual" }            (non-Nigeria / no GIG coverage)
 *
 * Quote for display only. /api/orders recomputes the fee authoritatively.
 */
export async function POST(request: Request) {
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`shipping-quote:${ip}`, 30, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const raw = await readJsonObject(request, 8_000)
    const country = String(raw.country ?? "").trim()
    const state = String(raw.state ?? "").trim()
    const city = String(raw.city ?? "").trim()
    if (!country || !state) return jsonError("Select your country and state.", 400)

    const units = Math.min(9999, Math.max(1, Math.floor(Number(raw.units)) || 1))
    const subtotal = Math.max(0, Math.round(Number(raw.subtotal)) || 0)

    const zone = resolveDeliveryZone({ country, state, city })

    if (zone === "ibadan_flat") {
      return NextResponse.json({ zone, feeNgn: deliveryConfig.flatIbadanFeeNgn() })
    }
    if (zone === "oyo_manual" || zone === "manual") {
      return NextResponse.json({ zone })
    }

    // zone === "gig": map the state to a GIG station, then price terminals.
    if (!isGigConfigured()) return NextResponse.json({ zone: "manual" })
    const stateId = await gigStateIdByName(state)
    if (stateId == null) return NextResponse.json({ zone: "manual" }) // GIG doesn't serve it

    const options = await getGigTerminalOptions(stateId, { units, subtotalNgn: subtotal })
    if (options.length === 0) return NextResponse.json({ zone: "manual" })
    return NextResponse.json({ zone: "gig", options })
  } catch (err) {
    const detail = err instanceof GigApiError ? `${err.status} ${err.message}` : err instanceof Error ? err.message : String(err)
    console.error(`[shipping/quote] host=${gigBaseUrl()} error: ${detail}`)
    return jsonError("Could not fetch delivery options. Please try again.", 502)
  }
}
