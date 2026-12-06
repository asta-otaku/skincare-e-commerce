/**
 * Delivery orchestration: zones, origin config, and GIG terminal-pickup options.
 *
 * Which addresses use GIG is decided in lib/delivery/rules.ts (everything in Nigeria
 * outside the owner's Ibadan LGA list, including the rest of Oyo State). This module
 * only prices GIG terminal pickup, live via /price/v3.
 */

import { priceShipment } from "./pricing"
import { getServiceCentresByStation, getStationsByState } from "./stations"
import { GigPickUpOption, type GigLatLng } from "./types"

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
 * List GIG terminal-pickup options for a destination state: one representative
 * terminal (primary service centre) per giggo-active station, priced live.
 * Returns [] for states with no GIG coverage.
 */
export async function getGigTerminalOptions(
  stateId: number,
  cart: CartSummary,
): Promise<GigDeliveryOption[]> {
  const stations = (await getStationsByState(stateId)).slice(0, gigConfig.maxStationsPerState())
  const weightKg = cartWeightKg(cart)

  const results = await Promise.allSettled(
    stations.map(async station => {
      const centres = await getServiceCentresByStation(station.StationId)
      const centre = centres[0]
      if (!centre) return null

      const price = await priceShipment({
        senderStationId: gigConfig.originStationId(),
        receiverStationId: station.StationId,
        senderLocation: gigConfig.originLocation(),
        receiverLocation: { Latitude: Number(centre.Latitude), Longitude: Number(centre.Longitude) },
        pickUpOptions: GigPickUpOption.TerminalPickup,
        weightKg,
        valueNgn: cart.subtotalNgn,
      })

      const option: GigDeliveryOption = {
        id: gigOptionId(station.StationId, centre.ServiceCentreId),
        provider: "gig",
        stationId: station.StationId,
        stationName: station.StationName,
        serviceCentreId: centre.ServiceCentreId,
        serviceCentreName: centre.ServiceCentreName,
        address: (centre.Address ?? "").trim(),
        priceNgn: Math.round(price.GrandTotal),
      }
      return option
    }),
  )

  return results
    .filter((r): r is PromiseFulfilledResult<GigDeliveryOption | null> => r.status === "fulfilled")
    .map(r => r.value)
    .filter((o): o is GigDeliveryOption => o !== null)
    .sort((a, b) => a.priceNgn - b.priceNgn)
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

  const price = await priceShipment({
    senderStationId: gigConfig.originStationId(),
    receiverStationId: stationId,
    senderLocation: gigConfig.originLocation(),
    receiverLocation: { Latitude: Number(centre.Latitude), Longitude: Number(centre.Longitude) },
    pickUpOptions: GigPickUpOption.TerminalPickup,
    weightKg: cartWeightKg(cart),
    valueNgn: cart.subtotalNgn,
  })

  return {
    priceNgn: Math.round(price.GrandTotal),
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

function distanceSq(a: GigLatLng, b: GigLatLng): number {
  const dLat = a.Latitude - b.Latitude
  const dLng = (a.Longitude - b.Longitude) * Math.cos((a.Latitude * Math.PI) / 180)
  return dLat * dLat + dLng * dLng
}

/**
 * Price GIG home delivery to an approximate receiver location: routed through the state's
 * GIG station whose primary service centre is nearest. Returns null if GIG has no station
 * with a service centre in the state. Throws on GIG API errors.
 */
export async function priceGigHomeDelivery(
  stateId: number,
  receiverLocation: GigLatLng,
  cart: CartSummary,
): Promise<GigHomeQuote | null> {
  const stations = (await getStationsByState(stateId)).slice(0, gigConfig.maxStationsPerState())
  const withCentres = await Promise.all(
    stations.map(async station => ({ station, centre: (await getServiceCentresByStation(station.StationId))[0] })),
  )
  const candidates = withCentres.filter(c => c.centre)
  if (!candidates.length) return null
  const nearest = candidates.reduce((best, c) => {
    const loc = { Latitude: Number(c.centre!.Latitude), Longitude: Number(c.centre!.Longitude) }
    const bestLoc = { Latitude: Number(best.centre!.Latitude), Longitude: Number(best.centre!.Longitude) }
    return distanceSq(loc, receiverLocation) < distanceSq(bestLoc, receiverLocation) ? c : best
  })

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
