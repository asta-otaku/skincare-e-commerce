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

/** Returns the raw GIG price breakdown. `GrandTotal` is the amount to charge. */
export async function priceShipment(input: PriceShipmentInput): Promise<GigPriceV3Response> {
  const body: GigPriceV3Request = {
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

  return gigFetch<GigPriceV3Response>("/price/v3", { method: "POST", body })
}
