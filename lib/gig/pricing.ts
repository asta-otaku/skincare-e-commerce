/**
 * GIG shipment pricing (POST /price/v3).
 *
 * The request body mirrors the exact shape verified working against staging:
 *   ShipmentType 1 (weight-based) + IsVolumetric:false + Weight, VehicleType 2.
 */

import { gigFetch } from "./client"
import { GigShipmentType } from "./types"
import type { GigLatLng, GigPriceV3Request, GigPriceV3Response } from "./types"

export type PriceShipmentInput = {
  senderStationId: number
  receiverStationId: number
  senderLocation: GigLatLng
  receiverLocation: GigLatLng
  pickUpOptions: number
  /** Total parcel weight in kg. */
  weightKg: number
  /** Declared value (for insurance), in NGN. */
  valueNgn: number
  itemName?: string
  vehicleType?: number
}

/**
 * Short-lived price cache, keyed by the exact /price/v3 body. One checkout asks GIG for
 * every terminal plus home delivery, and asks again whenever the shopper changes a field;
 * the order route then re-prices the same choice. Identical requests inside the window are
 * answered from memory, and concurrent ones share a single call. Per server instance.
 */
const PRICE_TTL_MS = 15 * 60_000
const PRICE_CACHE_MAX = 500
const priceCache = new Map<string, { at: number; value: Promise<GigPriceV3Response> }>()

/** Clear the price cache (scripts/tests). */
export function clearPriceCache() {
  priceCache.clear()
}

/** Returns the raw GIG price breakdown. `GrandTotal` is the amount to charge. */
export async function priceShipment(input: PriceShipmentInput): Promise<GigPriceV3Response> {
  const key = JSON.stringify(priceBody(input))
  const hit = priceCache.get(key)
  if (hit && Date.now() - hit.at < PRICE_TTL_MS) return hit.value

  const value = gigFetch<GigPriceV3Response>("/price/v3", { method: "POST", body: priceBody(input) })
  priceCache.set(key, { at: Date.now(), value })
  // Never keep a failure: the next request tries GIG again.
  value.catch(() => {
    if (priceCache.get(key)?.value === value) priceCache.delete(key)
  })
  if (priceCache.size > PRICE_CACHE_MAX) {
    const oldest = priceCache.keys().next().value
    if (oldest !== undefined) priceCache.delete(oldest)
  }
  return value
}

function priceBody(input: PriceShipmentInput): GigPriceV3Request {
  return {
    SenderStationId: input.senderStationId,
    ReceiverStationId: input.receiverStationId,
    SenderLocation: input.senderLocation,
    ReceiverLocation: input.receiverLocation,
    PickUpOptions: input.pickUpOptions,
    VehicleType: input.vehicleType ?? 2,
    ShipmentItems: [
      {
        Quantity: 1,
        ShipmentType: GigShipmentType.WeightBased,
        IsVolumetric: false,
        Weight: input.weightKg,
        ItemName: input.itemName ?? "Skincare order",
        Value: Math.round(input.valueNgn),
      },
    ],
  }
}
