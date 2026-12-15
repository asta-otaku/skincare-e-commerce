/**
 * GIG geographical data: stations and service centres.
 *
 * These change rarely, so they are cached in-process. A single server instance
 * refetches at most once per TTL; the data is small (~43 stations).
 */

import { gigFetch } from "./client"
import type { GigServiceCentre, GigStation } from "./types"

const TTL_MS = 6 * 60 * 60_000 // 6 hours

let stationsCache: { at: number; data: GigStation[] } | null = null
const serviceCentresCache = new Map<number, { at: number; data: GigServiceCentre[] }>()

/** All local (Nigeria) stations. Cached. */
export async function getLocalStations(): Promise<GigStation[]> {
  if (stationsCache && Date.now() - stationsCache.at < TTL_MS) return stationsCache.data
  const data = (await gigFetch<GigStation[]>("/localstations/get")) ?? []
  stationsCache = { at: Date.now(), data }
  return data
}

/** Giggo-active stations in a given state. */
export async function getStationsByState(stateId: number): Promise<GigStation[]> {
  const all = await getLocalStations()
  return all.filter(s => s.StateId === stateId && s.GiggoActive && !s.IsDeleted)
}

/** Service centres (terminals) for a station. Cached per station. */
export async function getServiceCentresByStation(stationId: number): Promise<GigServiceCentre[]> {
  const hit = serviceCentresCache.get(stationId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data
  const raw =
    (await gigFetch<GigServiceCentre[]>("/serviceCentresByStation", {
      query: { StationId: stationId },
    })) ?? []
  // Keep only this station's terminals. If GIG ever ignores the StationId filter, a customer in
  // Kano must not be offered a Lagos terminal (seen on the live site, Dec 2026).
  const data = raw.filter(c => c.StationId == null || Number(c.StationId) === stationId)
  if (data.length < raw.length) {
    console.error(`[gig] serviceCentresByStation ${stationId}: dropped ${raw.length - data.length} of ${raw.length} terminals from other stations`)
  }
  serviceCentresCache.set(stationId, { at: Date.now(), data })
  return data
}

/** Clear caches (useful for scripts/tests). */
export function clearStationCaches() {
  stationsCache = null
  serviceCentresCache.clear()
}
