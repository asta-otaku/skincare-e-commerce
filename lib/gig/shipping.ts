/**
 * Delivery orchestration: zones, origin config, and GIG terminal-pickup options.
 *
 * Which addresses use GIG is decided in lib/delivery/rules.ts (Nigerian states other than
 * Oyo). This module prices GIG terminal pickup and home delivery, live via /price/v3.
 */

import { priceShipment } from "./pricing"
import { getServiceCentresByStation, getStationsByState } from "./stations"
import { distanceSq, isPublicTerminal, pricingTerminal, rankTerminals, terminalPoint } from "./terminals"
import { GigPickUpOption, type GigLatLng, type GigServiceCentre } from "./types"

function num(env: string | undefined, fallback: number): number {
  const n = Number(env)
  return Number.isFinite(n) && env !== undefined && env !== "" ? n : fallback
}

/** Origin + zone config. Defaults are the verified Ibadan values; env can override. */
export const gigConfig = {
  oyoStateId: () => num(process.env.GIG_OYO_STATE_ID, 30),
  originStationId: () => num(process.env.GIG_ORIGIN_STATION_ID, 14),
  originServiceCentreId: () => num(process.env.GIG_ORIGIN_SERVICE_CENTRE_ID, 44),
  originLocation: () => ({
    Latitude: num(process.env.GIG_ORIGIN_LAT, 7.3702742),
    Longitude: num(process.env.GIG_ORIGIN_LNG, 3.8595077),
  }),
  defaultItemWeightKg: () => num(process.env.GIG_DEFAULT_ITEM_WEIGHT_KG, 0.5),
  minWeightKg: () => num(process.env.GIG_MIN_WEIGHT_KG, 0.5),
  maxStationsPerState: () => num(process.env.GIG_MAX_STATIONS_PER_STATE, 6),
}

export type CartSummary = {
  /** Total number of units across the cart. */
  units: number
  /** Order subtotal in NGN (used as declared value for insurance). */
  subtotalNgn: number
}

/** Light skincare: estimate parcel weight from unit count. */
export function cartWeightKg(cart: CartSummary): number {
  const est = cart.units * gigConfig.defaultItemWeightKg()
  return Math.max(gigConfig.minWeightKg(), est)
}

export type GigDeliveryOption = {
  /** Stable id encoding the destination, e.g. "gig:4:540". */
  id: string
  provider: "gig"
  stationId: number
  stationName: string
  serviceCentreId: number
  serviceCentreName: string
  address: string
  priceNgn: number
}

/** Build the "gig:<station>:<centre>" option id. */
export function gigOptionId(stationId: number, serviceCentreId: number): string {
  return `gig:${stationId}:${serviceCentreId}`
}

export function parseGigOptionId(id: string): { stationId: number; serviceCentreId: number } | null {
  const m = /^gig:(\d+):(\d+)$/.exec(id)
  if (!m) return null
  return { stationId: Number(m[1]), serviceCentreId: Number(m[2]) }
}

/**
 * Terminal pickup price for a station. One price covers every terminal of the station, so the
 * quote and the order charge the same whichever terminal is chosen.
 */
async function priceStationPickup(stationId: number, centres: GigServiceCentre[], cart: CartSummary): Promise<number> {
  const to = pricingTerminal(centres)
  if (!to) throw new Error(`GIG station ${stationId} has no service centre`)
  const price = await priceShipment({
    senderStationId: gigConfig.originStationId(),
    receiverStationId: stationId,
    senderLocation: gigConfig.originLocation(),
    receiverLocation: { Latitude: Number(to.Latitude), Longitude: Number(to.Longitude) },
    pickUpOptions: GigPickUpOption.TerminalPickup,
    weightKg: cartWeightKg(cart),
    valueNgn: cart.subtotalNgn,
  })
  return Math.round(price.GrandTotal)
}

/**
 * Every public GIG terminal in a destination state, priced live per station. Terminals in
 * the shopper's town come first, then nearest first. Returns [] for states with no GIG coverage.
 */
export async function getGigTerminalOptions(
  stateId: number,
  cart: CartSummary,
  near: { city: string; location: GigLatLng | null } = { city: "", location: null },
): Promise<GigDeliveryOption[]> {
  const stations = (await getStationsByState(stateId)).slice(0, gigConfig.maxStationsPerState())

  const results = await Promise.allSettled(
    stations.map(async station => {
      const centres = await getServiceCentresByStation(station.StationId)
      const open = centres.filter(isPublicTerminal)
      if (!open.length) return []
      const priceNgn = await priceStationPickup(station.StationId, centres, cart)
      return open.map(centre => ({ station, centre, priceNgn }))
    }),
  )
  const priced = results.flatMap(r => (r.status === "fulfilled" ? r.value : []))
  const byCentre = new Map(priced.map(p => [p.centre, p]))

  return rankTerminals(priced.map(p => p.centre), near.city, near.location).map(centre => {
    const { station, priceNgn } = byCentre.get(centre)!
    return {
      id: gigOptionId(station.StationId, centre.ServiceCentreId),
      provider: "gig",
      stationId: station.StationId,
      stationName: station.StationName,
      serviceCentreId: centre.ServiceCentreId,
      serviceCentreName: centre.ServiceCentreName.trim(),
      address: (centre.Address ?? "").trim(),
      priceNgn,
    }
  })
}

/**
 * Authoritatively re-price one chosen terminal option (server-side trust).
 * Returns the price in NGN, or throws if the centre/station can't be found.
 */
export async function priceGigTerminalOption(
  stationId: number,
  serviceCentreId: number,
  cart: CartSummary,
): Promise<{ priceNgn: number; serviceCentreName: string; address: string; stationName: string }> {
  const centres = await getServiceCentresByStation(stationId)
  const centre = centres.find(c => c.ServiceCentreId === serviceCentreId)
  if (!centre) throw new Error(`GIG service centre ${serviceCentreId} not found for station ${stationId}`)

  return {
    priceNgn: await priceStationPickup(stationId, centres, cart),
    serviceCentreName: centre.ServiceCentreName,
    address: (centre.Address ?? "").trim(),
    stationName: centre.StationName,
  }
}

/** Option id for GIG home delivery. The server re-derives the destination from the address. */
export const GIG_HOME_OPTION = "gig:home"

export type GigHomeQuote = {
  priceNgn: number
  stationId: number
  stationName: string
}

/**
 * Price GIG home delivery to an approximate receiver location: routed through the state's
 * GIG station with the nearest terminal. Returns null if GIG has no station
 * with a service centre in the state. Throws on GIG API errors.
 */
export async function priceGigHomeDelivery(
  stateId: number,
  receiverLocation: GigLatLng,
  cart: CartSummary,
): Promise<GigHomeQuote | null> {
  const stations = (await getStationsByState(stateId)).slice(0, gigConfig.maxStationsPerState())
  const candidates = (
    await Promise.all(
      stations.map(async station => {
        const centres = await getServiceCentresByStation(station.StationId)
        const distances = centres.filter(isPublicTerminal).map(c => {
          const point = terminalPoint(c)
          return point ? distanceSq(point, receiverLocation) : Infinity
        })
        return centres.length ? [{ station, distance: Math.min(...distances, Infinity) }] : []
      }),
    )
  ).flat()
  if (!candidates.length) return null
  const nearest = candidates.reduce((best, c) => (c.distance < best.distance ? c : best))

  const price = await priceShipment({
    senderStationId: gigConfig.originStationId(),
    receiverStationId: nearest.station.StationId,
    senderLocation: gigConfig.originLocation(),
    receiverLocation,
    pickUpOptions: GigPickUpOption.HomeDelivery,
    weightKg: cartWeightKg(cart),
    valueNgn: cart.subtotalNgn,
  })
  return {
    priceNgn: Math.round(price.GrandTotal),
    stationId: nearest.station.StationId,
    stationName: nearest.station.StationName,
  }
}
