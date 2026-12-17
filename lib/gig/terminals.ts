/**
 * Which GIG terminals shoppers can choose, and in what order (pure; no API calls).
 *
 * GIG's list mixes public counters with partner companies' sites and test records, and has no
 * field telling them apart. Some coordinates are wrong too (swapped, zero, or another
 * country), so a terminal named after the shopper's town ranks above distance.
 */

import type { GigLatLng, GigServiceCentre } from "./types"

/** Company sites and test records on GIG's production list (checked 17 Dec 2026). */
const NOT_PUBLIC =
  /^(huawei|airtel|asfaar|assene|bosch|deep k|royal jewelry|slimmexx|ecommerce center|zz|test)/i

export function isPublicTerminal(c: GigServiceCentre): boolean {
  return !NOT_PUBLIC.test((c.ServiceCentreName ?? "").trim())
}

/** The terminal's coordinates, or null when they are not in Nigeria. */
export function terminalPoint(c: GigServiceCentre): GigLatLng | null {
  const Latitude = Number(c.Latitude)
  const Longitude = Number(c.Longitude)
  return Latitude >= 4 && Latitude <= 14 && Longitude >= 2.5 && Longitude <= 15 ? { Latitude, Longitude } : null
}

/** Rough distance for ranking only (squared degrees, longitude scaled). */
export function distanceSq(a: GigLatLng, b: GigLatLng): number {
  const dLat = a.Latitude - b.Latitude
  const dLng = (a.Longitude - b.Longitude) * Math.cos((a.Latitude * Math.PI) / 180)
  return dLat * dLat + dLng * dLng
}

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `

/** "IKEJA 2 (80, AWOLOWO WAY)" is in Ikeja; "ONITSHA ( NO 2 AWKA ROAD)" is not in Awka. */
function namedAfter(c: GigServiceCentre, city: string): boolean {
  const town = words(city)
  return town.trim() !== "" && words((c.ServiceCentreName ?? "").split("(")[0]).includes(town)
}

/** Terminals in the shopper's town first, then nearest first; unknown locations last. */
export function rankTerminals<T extends GigServiceCentre>(centres: T[], city: string, near: GigLatLng | null): T[] {
  const rank = (c: T) => {
    const point = terminalPoint(c)
    return { c, named: namedAfter(c, city) ? 0 : 1, distance: near && point ? distanceSq(point, near) : Infinity }
  }
  return centres
    .map(rank)
    .sort(
      (a, b) =>
        a.named - b.named ||
        (a.distance === b.distance ? 0 : a.distance - b.distance) ||
        a.c.ServiceCentreName.localeCompare(b.c.ServiceCentreName),
    )
    .map(r => r.c)
}

/**
 * The terminal a station is priced to. GIG charges the same for every terminal of a station
 * (checked for Lagos and Abuja, 17 Dec 2026), so one price covers them all.
 */
export function pricingTerminal<T extends GigServiceCentre>(centres: T[]): T | undefined {
  const open = centres.filter(isPublicTerminal)
  return open.find(c => terminalPoint(c)) ?? open[0] ?? centres[0]
}
