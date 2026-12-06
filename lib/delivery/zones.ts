/**
 * Delivery zones (destination -> how delivery is handled & priced).
 *
 *   - "gig"         Outside Oyo (served Nigerian states): GIG terminal pickup, live quote.
 *   - "ibadan_flat" Oyo + within the Ibadan metro: flat fee (configurable, "subject to review").
 *   - "oyo_manual"  Oyo, outside Ibadan: no fee at checkout; admin follows up on price.
 *   - "manual"      Anything else (e.g. outside Nigeria): no fee; admin follows up.
 *
 * ABC/DHL integrations later will replace some of the manual cases.
 */

import { getLocalStations } from "@/lib/gig/stations"

export type DeliveryZone = "gig" | "ibadan_flat" | "oyo_manual" | "manual"

function envNum(v: string | undefined, d: number): number {
  const n = Number(v)
  return v !== undefined && v !== "" && Number.isFinite(n) ? n : d
}

export const deliveryConfig = {
  /** Flat delivery fee (NGN) for the Ibadan metro. Subject to review. */
  flatIbadanFeeNgn: () => envNum(process.env.IBADAN_FLAT_DELIVERY_FEE, 3000),
}

/** Normalise a place name for comparison: lowercase, letters only. */
export function normPlace(s: string): string {
  return (s ?? "").toLowerCase().replace(/[^a-z]/g, "")
}

/**
 * Ibadan metro LGAs/towns that qualify for the flat rate. Also merged into Oyo's
 * city dropdown (the base dataset only lists "Ibadan"), so these are selectable.
 */
export const IBADAN_METRO_CITIES = [
  "Ibadan",
  "Ibadan North",
  "Ibadan North-East",
  "Ibadan North-West",
  "Ibadan South-East",
  "Ibadan South-West",
  "Akinyele",
  "Egbeda",
  "Ido",
  "Lagelu",
  "Oluyole",
  "Ona Ara",
  "Lalupon",
]
const IBADAN_METRO_SET = new Set(IBADAN_METRO_CITIES.map(normPlace))

export function isNigeria(country: string): boolean {
  const c = (country ?? "").trim().toLowerCase()
  return c === "nigeria" || c === "ng"
}
export function isOyoState(state: string): boolean {
  return normPlace(state) === normPlace("Oyo")
}
export function isIbadanMetro(city: string): boolean {
  return IBADAN_METRO_SET.has(normPlace(city))
}

export function resolveDeliveryZone(loc: {
  country: string
  state: string
  city: string
}): DeliveryZone {
  if (!isNigeria(loc.country)) return "manual"
  if (isOyoState(loc.state)) return isIbadanMetro(loc.city) ? "ibadan_flat" : "oyo_manual"
  return "gig"
}

/** country-state-city names that differ from GIG's station StateName. */
const STATE_ALIASES: Record<string, string> = {
  federalcapitalterritory: "abuja",
  fct: "abuja",
  nasarawa: "nassarawa",
}

/** Map a destination state name to a GIG StateId (null if GIG does not serve it). */
export async function gigStateIdByName(stateName: string): Promise<number | null> {
  const want = normPlace(stateName)
  const alias = STATE_ALIASES[want]
  const stations = await getLocalStations()
  const hit = stations.find(s => {
    const n = normPlace(s.StateName)
    return n === want || (alias && n === alias)
  })
  return hit?.StateId ?? null
}
