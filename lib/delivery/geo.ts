/**
 * Approximate coordinates for a Nigerian address, from the offline country-state-city data:
 * the chosen town, else the state's centre. Used to price GIG home delivery (GIG needs a
 * receiver location); the owner confirms the exact address when she books the waybill.
 */

import { City, State } from "country-state-city"
import type { GigLatLng } from "@/lib/gig/types"
import { normPlace } from "./rules"
import { STATE_ALIASES } from "./zones"

export function approxNigeriaLocation(stateName: string, cityName: string): GigLatLng | null {
  const want = normPlace(stateName)
  const names = new Set([want, ...(STATE_ALIASES[want] ?? [])])
  const states = State.getStatesOfCountry("NG")
  // The capital: GIG and shoppers say "FCT"/"Abuja"; the dataset's code is "FC".
  const state =
    states.find(s => names.has(normPlace(s.name))) ??
    (names.has("fct") ? states.find(s => s.isoCode === "FC") : undefined)
  if (!state) return null
  const city = cityName
    ? City.getCitiesOfState("NG", state.isoCode).find(c => normPlace(c.name) === normPlace(cityName))
    : undefined
  const lat = Number(city?.latitude ?? state.latitude)
  const lng = Number(city?.longitude ?? state.longitude)
  return Number.isFinite(lat) && Number.isFinite(lng) ? { Latitude: lat, Longitude: lng } : null
}
