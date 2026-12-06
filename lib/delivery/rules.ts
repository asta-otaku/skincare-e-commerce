/**
 * Delivery fee rules: pure functions, no I/O. Shared by /api/shipping/quote (display) and
 * /api/orders (authoritative), and unit-tested in e2e/delivery-rules.spec.ts.
 *
 *   Zone "ibadan": Oyo State + an LGA on the owner's Ibadan list (Admin → Delivery).
 *     Sale on:  one option, the flat sale fee; free when the original-price items total
 *               is MORE than the Ibadan threshold.
 *     Sale off: Standard or Express (owner's rider), shopper chooses.
 *   Zone "gig": every other Nigerian state (not Oyo).
 *     Live GIG rate (home delivery or terminal pickup); the owner's fallback price if GIG
 *     is down and she has set one.
 *     Sale on: free when the original-price items total is MORE than the other-states threshold.
 *   Zone "manual": the rest of Oyo State (owner decision, Dec 2026: GIG only has an Ibadan
 *     station there), outside Nigeria, and anywhere GIG can't price (not served, API down,
 *     no fallback set). No fee at checkout; the owner contacts the customer to arrange it.
 *
 * "Original-price items total" = each line's regular (pre-sale) unit price x quantity,
 * before sale prices, volume tiers and discount codes. Delivery is not part of it.
 */

import {
  DELIVERY_TIMES,
  isSaleActive,
  type DeliverySettings,
  type IbadanLga,
} from "./settings"

export type DeliveryZone = "ibadan" | "gig" | "manual"

export type DeliveryOption = {
  id: string
  label: string
  /** Shown under the label. Empty when there is nothing reliable to promise. */
  eta: string
  feeNgn: number
}

export const IBADAN_OPTION = {
  sale: "ibadan:sale",
  standard: "ibadan:standard",
  express: "ibadan:express",
} as const

/** GIG could not be priced; the owner's fallback price applies and she picks the terminal. */
export const GIG_FALLBACK_OPTION = "gig:fallback"

export function normPlace(s: string): string {
  return (s ?? "").toLowerCase().replace(/[^a-z]/g, "")
}

export function isNigeria(country: string): boolean {
  const c = (country ?? "").trim().toLowerCase()
  return c === "nigeria" || c === "ng"
}

export function isOyoState(state: string): boolean {
  return normPlace(state) === "oyo"
}

/** The owner's Ibadan LGA entry for a name, or null if it isn't on the list. */
export function findIbadanLga(settings: DeliverySettings, lga: string): IbadanLga | null {
  const want = normPlace(lga)
  if (!want) return null
  return settings.ibadanAreas.find(e => normPlace(e.lga) === want) ?? null
}

/**
 * Zone for an address. The Ibadan rate is decided by the LGA alone: an "Other area in
 * this LGA" choice, or an area the owner removed while the shopper had checkout open,
 * still counts, so a missing neighbourhood never blocks a customer.
 */
export function resolveZone(
  loc: { country: string; state: string; lga?: string | null },
  settings: DeliverySettings,
): DeliveryZone {
  if (!isNigeria(loc.country)) return "manual"
  if (isOyoState(loc.state)) return findIbadanLga(settings, loc.lga ?? "") ? "ibadan" : "manual"
  return "gig"
}

/** Free delivery? Only while the sale is on, and only strictly ABOVE the threshold. */
export function isFreeDelivery(
  zone: DeliveryZone,
  originalItemsTotalNgn: number,
  settings: DeliverySettings,
  now: Date = new Date(),
): boolean {
  if (zone === "manual" || !isSaleActive(settings, now)) return false
  const threshold =
    zone === "ibadan" ? settings.sale.ibadanFreeAboveNgn : settings.sale.otherFreeAboveNgn
  return originalItemsTotalNgn > threshold
}

/**
 * A Nigerian order arranged after checkout (rest of Oyo, or GIG unavailable) that the sale
 * would make free. Nothing is charged at checkout either way; this tells the owner not to
 * charge for delivery when she follows up.
 */
export function manualQualifiesForFree(
  country: string,
  originalItemsTotalNgn: number,
  settings: DeliverySettings,
  now: Date = new Date(),
): boolean {
  return (
    isNigeria(country) &&
    isSaleActive(settings, now) &&
    originalItemsTotalNgn > settings.sale.otherFreeAboveNgn
  )
}

/** Ibadan rider options for this cart, fees already applied. */
export function ibadanOptions(
  originalItemsTotalNgn: number,
  settings: DeliverySettings,
  now: Date = new Date(),
): DeliveryOption[] {
  if (isSaleActive(settings, now)) {
    const free = isFreeDelivery("ibadan", originalItemsTotalNgn, settings, now)
    return [
      {
        id: IBADAN_OPTION.sale,
        label: "Ibadan delivery",
        // Sale orders are dispatched after the sale; the owner sends dispatch details.
        eta: "",
        feeNgn: free ? 0 : settings.sale.ibadanFlatFeeNgn,
      },
    ]
  }
  return [
    {
      id: IBADAN_OPTION.standard,
      label: "Standard",
      eta: DELIVERY_TIMES.standard,
      feeNgn: settings.standardFeeNgn,
    },
    {
      id: IBADAN_OPTION.express,
      label: "Express",
      eta: DELIVERY_TIMES.express,
      feeNgn: settings.expressFeeNgn,
    },
  ]
}

/** Owner's fallback price for a state when GIG can't be priced, or null if none is set. */
export function gigFallbackFee(settings: DeliverySettings, state: string): number | null {
  const want = normPlace(state)
  for (const [name, fee] of Object.entries(settings.gigFallback.byState)) {
    if (normPlace(name) === want && fee > 0) return fee
  }
  return settings.gigFallback.defaultFeeNgn > 0 ? settings.gigFallback.defaultFeeNgn : null
}
