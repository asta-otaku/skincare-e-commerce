/**
 * GIG shipment capture / booking (POST /capture/preshipment).
 *
 * Creates the waybill and (per GIG's model) debits the account WALLET. The wallet
 * is topped up per-order AFTER payment is confirmed, so booking is a deliberate
 * step taken once the wallet has funds — triggered manually/by an admin, NEVER
 * automatically at payment time (an unfunded wallet would make capture fail).
 * It is a write; never call it speculatively.
 *
 * Sender (origin) details default to the business pickup address below; the phone
 * falls back to the storefront WhatsApp number. Any can be overridden via env:
 *   GIG_SENDER_NAME, GIG_SENDER_PHONE, GIG_SENDER_ADDRESS
 */

const DEFAULT_SENDER_ADDRESS =
  "No 10 Alaba Harmony Quarters Elewuro estate Akobo Ojunrin Ibadan"

import { gigFetch } from "./client"
import { getServiceCentresByStation } from "./stations"
import { cartWeightKg, gigConfig } from "./shipping"
import { GigShipmentType } from "./types"
import type { CartSummary } from "./shipping"
import type { GigCaptureRequest, GigCaptureResponse } from "./types"

export type CaptureShipmentInput = {
  receiverName: string
  receiverPhone: string
  receiverAddress: string
  stationId: number
  serviceCentreId: number
  cart: CartSummary
  itemName?: string
}

function senderDetails() {
  const loc = gigConfig.originLocation()
  const address = process.env.GIG_SENDER_ADDRESS || DEFAULT_SENDER_ADDRESS
  return {
    SenderName: process.env.GIG_SENDER_NAME || "HAYDA SKINCo.",
    SenderPhoneNumber: process.env.GIG_SENDER_PHONE || process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "",
    SenderAddress: address,
    InputtedSenderAddress: address,
    SenderLocality: "Ibadan",
    SenderStationId: gigConfig.originStationId(),
    SenderLocation: { Latitude: loc.Latitude, Longitude: loc.Longitude },
  }
}

/**
 * Book a terminal-pickup shipment to the chosen GIG service centre.
 * Returns the waybill. Throws GigApiError on failure (e.g. insufficient wallet).
 */
export async function captureTerminalShipment(input: CaptureShipmentInput): Promise<string> {
  const centres = await getServiceCentresByStation(input.stationId)
  const centre = centres.find(c => c.ServiceCentreId === input.serviceCentreId)
  if (!centre) {
    throw new Error(`GIG service centre ${input.serviceCentreId} not found for station ${input.stationId}`)
  }

  const body: GigCaptureRequest = {
    SenderDetails: senderDetails(),
    ReceiverDetails: {
      ReceiverName: input.receiverName,
      ReceiverPhoneNumber: input.receiverPhone,
      ReceiverAddress: input.receiverAddress,
      InputtedReceiverAddress: input.receiverAddress,
      ReceiverStationId: input.stationId,
      DestinationServiceCenterId: input.serviceCentreId,
      ReceiverLocation: {
        Latitude: Number(centre.Latitude),
        Longitude: Number(centre.Longitude),
        FormattedAddress: (centre.Address ?? "").trim(),
        Name: centre.ServiceCentreName,
      },
    },
    ShipmentDetails: { VehicleType: 2 },
    ShipmentItems: [
      {
        Quantity: 1,
        ShipmentType: GigShipmentType.WeightBased,
        IsVolumetric: false,
        Weight: cartWeightKg(input.cart),
        ItemName: input.itemName ?? "Skincare order",
        Value: Math.round(input.cart.subtotalNgn),
      },
    ],
  }

  const res = await gigFetch<GigCaptureResponse>("/capture/preshipment", { method: "POST", body })
  if (!res?.Waybill) throw new Error("GIG capture succeeded but returned no waybill")
  return res.Waybill
}

/**
 * Cancel a booked shipment. Returns a ReturnWaybill when GIG had already assigned/
 * picked it up (HTTP 201) and issues a return instead of a plain cancellation.
 */
export async function cancelShipment(
  waybill: string,
  reason?: string,
): Promise<{ waybill: string; returnWaybill?: string }> {
  const res = await gigFetch<{ Waybill?: string; ReturnWaybill?: string }>("/cancel/preshipment", {
    method: "POST",
    body: { Waybill: waybill, CancelReason: reason ?? "Cancelled by admin" },
  })
  return { waybill: res?.Waybill ?? waybill, returnWaybill: res?.ReturnWaybill }
}
