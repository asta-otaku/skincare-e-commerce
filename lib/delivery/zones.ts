/**
 * GIG state lookup. Zone and fee rules live in lib/delivery/rules.ts; the owner's
 * editable settings (Ibadan areas, fees, sale dates) in lib/delivery/settings.ts.
 */

import { getLocalStations } from "@/lib/gig/stations"
import { normPlace } from "./rules"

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
