/**
 * Approximate coordinates for a Nigerian address, from the offline country-state-city data:
 * the chosen town, else the state's centre. Used to price GIG home delivery (GIG needs a
 * receiver location); the owner confirms the exact address when she books the waybill.
 */

import { City, State } from "country-state-city"
import type { GigLatLng } from "@/lib/gig/types"
import { normPlace } from "./rules"

export function approxNigeriaLocation(stateName: string, cityName: string): GigLatLng | null {
  const want = normPlace(stateName)
  const state = State.getStatesOfCountry("NG").find(
    s => normPlace(s.name) === want || normPlace(s.name.replace(/ State$/i, "")) === want,
  )
  if (!state) return null
  const city = cityName
    ? City.getCitiesOfState("NG", state.isoCode).find(c => normPlace(c.name) === normPlace(cityName))
    : undefined
  const lat = Number(city?.latitude ?? state.latitude)
  const lng = Number(city?.longitude ?? state.longitude)
  return Number.isFinite(lat) && Number.isFinite(lng) ? { Latitude: lat, Longitude: lng } : null
}
