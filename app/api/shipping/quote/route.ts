import { NextResponse } from "next/server"
import {
  GIG_HOME_OPTION,
  getGigTerminalOptions,
  priceGigHomeDelivery,
  type GigDeliveryOption,
  type GigHomeQuote,
} from "@/lib/gig/shipping"
import { approxNigeriaLocation } from "@/lib/delivery/geo"
import { isGigConfigured, GigApiError, gigBaseUrl } from "@/lib/gig/client"
import { gigStateIdByName } from "@/lib/delivery/zones"
import { getDeliverySettings } from "@/lib/delivery/settings-server"
import { isSaleActive, DELIVERY_TIMES } from "@/lib/delivery/settings"
import {
  GIG_FALLBACK_OPTION,
  gigFallbackFee,
  ibadanOptions,
  isFreeDelivery,
  resolveZone,
  type DeliveryOption,
} from "@/lib/delivery/rules"
import { originalItemsTotal, type TotalLine } from "@/lib/delivery/original-total"
import { createAdminClient } from "@/lib/supabase/admin"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { jsonError, readJsonObject } from "@/lib/api-guard"

/**
 * Delivery options for a destination (country / state / Ibadan LGA) and cart.
 *
 *   ibadan -> { zone, saleActive, free, options: DeliveryOption[] }   (owner's rider)
 *   gig    -> { zone, saleActive, free, options: GigDeliveryOption[], home? } (live GIG
 *             terminal pickup, plus home delivery to the town when GIG can price it)
 *             or { ..., fallback: DeliveryOption }  when GIG can't be priced and the owner
 *             has set a fallback price (or the order ships free)
 *   manual -> { zone }                                                 (outside Nigeria)
 *
 * The free-delivery check uses the cart's original-price total, computed here from the
 * database. For display only: /api/orders recomputes everything authoritatively.
 */

const MAX_LINES = 50

function parseLines(raw: unknown): TotalLine[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_LINES).flatMap(entry => {
    if (!entry || typeof entry !== "object") return []
    const l = entry as Record<string, unknown>
    const productId = typeof l.productId === "string" ? l.productId.slice(0, 160) : ""
    const quantity = Math.min(999, Math.max(1, Math.floor(Number(l.quantity)) || 1))
    const sku = l.skuPrice == null ? undefined : Number(l.skuPrice)
    return productId ? [{ productId, quantity, skuPrice: Number.isFinite(sku) ? sku : undefined }] : []
  })
}

export async function POST(request: Request) {
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`shipping-quote:${ip}`, 30, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const raw = await readJsonObject(request, 16_000)
    const country = String(raw.country ?? "").trim()
    const state = String(raw.state ?? "").trim()
    const lga = String(raw.lga ?? "").trim()
    const city = String(raw.city ?? "").trim().slice(0, 80)
    if (!country || !state) return jsonError("Select your country and state.", 400)

    const lines = parseLines(raw.items)
    const units = Math.max(1, lines.reduce((s, l) => s + l.quantity, 0))
    const subtotal = Math.max(0, Math.round(Number(raw.subtotal)) || 0)

    const settings = await getDeliverySettings()
    const now = new Date()
    const zone = resolveZone({ country, state, lga }, settings)
    if (zone === "manual") return NextResponse.json({ zone })

    const db = createAdminClient()
    const originalTotal = db ? await originalItemsTotal(db, lines) : 0
    const saleActive = isSaleActive(settings, now)
    const free = isFreeDelivery(zone, originalTotal, settings, now)

    if (zone === "ibadan") {
      return NextResponse.json({
        zone,
        saleActive,
        free,
        options: ibadanOptions(originalTotal, settings, now),
      })
    }

    // zone === "gig": live terminal prices, or the owner's fallback price.
    const fallbackFee = free ? 0 : gigFallbackFee(settings, state)
    const fallback: DeliveryOption | null =
      fallbackFee == null
        ? null
        : {
            id: GIG_FALLBACK_OPTION,
            label: "GIG delivery",
            eta: DELIVERY_TIMES.otherStates,
            feeNgn: fallbackFee,
          }

    let options: GigDeliveryOption[] = []
    let home: GigHomeQuote | null = null
    let gigFailed = !isGigConfigured()
    if (!gigFailed) {
      try {
        const stateId = await gigStateIdByName(state)
        if (stateId != null) {
          const cart = { units, subtotalNgn: subtotal }
          const location = approxNigeriaLocation(state, city)
          const [terminals, homeQuote] = await Promise.allSettled([
            getGigTerminalOptions(stateId, cart),
            location ? priceGigHomeDelivery(stateId, location, cart) : Promise.resolve(null),
          ])
          if (terminals.status === "fulfilled") options = terminals.value
          if (homeQuote.status === "fulfilled") home = homeQuote.value
          if (terminals.status === "rejected" && homeQuote.status === "rejected") throw terminals.reason
          if (homeQuote.status === "rejected") console.error("[shipping/quote] home delivery:", String(homeQuote.reason))
        }
      } catch (err) {
        gigFailed = true
        const detail =
          err instanceof GigApiError ? `${err.status} ${err.message}` : err instanceof Error ? err.message : String(err)
        console.error(`[shipping/quote] host=${gigBaseUrl()} error: ${detail}`)
      }
    }

    const homeOption: DeliveryOption | null = home
      ? {
          id: GIG_HOME_OPTION,
          label: "GIG Home Delivery",
          eta: DELIVERY_TIMES.otherStates,
          feeNgn: free ? 0 : home.priceNgn,
        }
      : null

    if (options.length > 0 || homeOption) {
      return NextResponse.json({ zone, saleActive, free, options, home: homeOption })
    }
    if (fallback) {
      return NextResponse.json({ zone, saleActive, free, options: [], fallback })
    }
    if (gigFailed) return jsonError("Could not fetch delivery options. Please try again.", 502)
    // GIG answered but doesn't serve this state, and no fallback price is set.
    return NextResponse.json({ zone: "manual" })
  } catch (err) {
    console.error("[shipping/quote]", err instanceof Error ? err.message : String(err))
    return jsonError("Could not fetch delivery options. Please try again.", 502)
  }
}
