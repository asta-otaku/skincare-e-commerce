/**
 * GIG state lookup. Zone and fee rules live in lib/delivery/rules.ts; the owner's
 * editable settings (Ibadan areas, fees, sale dates) in lib/delivery/settings.ts.
 */

import { getLocalStations } from "@/lib/gig/stations"
import { normPlace } from "./rules"

/**
 * country-state-city names that differ from GIG's station StateName. Verified against
 * GIG's station list (Dec 2026): the capital is StateName "FCT" (station "ABUJA").
 * Exported for the address-coordinates lookup in ./geo.ts.
 */
export const STATE_ALIASES: Record<string, string[]> = {
  // Checkout (country-state-city) calls it "Abuja Federal Capital Territory".
  abujafederalcapitalterritory: ["fct", "abuja"],
  federalcapitalterritory: ["fct", "abuja"],
  fct: ["fct", "abuja"],
  abuja: ["fct", "abuja"],
  nasarawa: ["nassarawa"],
}

/** Map a destination state name to a GIG StateId (null if GIG does not serve it). */
export async function gigStateIdByName(stateName: string): Promise<number | null> {
  const want = normPlace(stateName)
  const names = new Set([want, ...(STATE_ALIASES[want] ?? [])])
  const stations = await getLocalStations()
  const hit = stations.find(s => names.has(normPlace(s.StateName)))
  return hit?.StateId ?? null
}
