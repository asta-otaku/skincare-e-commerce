/**
 * GIG shipment tracking (GET /track/mobileShipment).
 */

import { gigFetch } from "./client"
import type { GigTrackingResult } from "./types"

/** Track one waybill. Returns the tracking record, or null if not found. */
export async function trackShipment(waybill: string): Promise<GigTrackingResult | null> {
  const data = await gigFetch<GigTrackingResult[]>("/track/mobileShipment", {
    query: { Waybill: waybill },
  })
  return Array.isArray(data) ? (data[0] ?? null) : null
}

/** The latest tracking event's status/reason, for display. */
export function latestTrackingStatus(
  result: GigTrackingResult | null,
): { status: string; reason?: string; at?: string } | null {
  const events = result?.MobileShipmentTrackings
  if (!events || events.length === 0) return null
  const last = events[events.length - 1]
  return { status: last.Status, reason: last.ScanStatusReason, at: last.DateTime }
}
