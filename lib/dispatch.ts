/**
 * Dispatch sheet: paid orders grouped the way they leave the shop, as CSV.
 *
 *   1. Ibadan rider     sorted by LGA, then area (one route per LGA)
 *   2. GIG home         sorted by state
 *   3. GIG pickup       sorted by state, then terminal
 *   4. GIG (fallback)   GIG couldn't price at checkout; confirm the terminal with the customer
 *   5. Arrange delivery rest of Oyo, outside Nigeria, GIG unavailable: contact the customer
 *   6. Recorded by owner  paid outside the website: she sends these herself (rider, courier) or they were collected
 *   7. Collect          neighbours with a private code: they collect from the owner, nothing is sent
 *   8. Other            older orders without a delivery snapshot
 *
 * Pure (no I/O): used by /api/admin/orders/dispatch and unit-tested in e2e/dispatch.spec.ts.
 */

import type { Order } from "@/lib/orders"
import { OFFLINE_DELIVERY_METHODS, OFFLINE_DELIVERY_PROVIDER, OFFLINE_ORDER_MESSAGES } from "@/lib/offline-order"
import { COLLECT_DELIVERY, PRIVATE_CODE_MESSAGES } from "@/lib/private-codes"

export const DISPATCH_GROUPS = [
  "Ibadan rider",
  "GIG home delivery",
  "GIG terminal pickup",
  "GIG (fallback price)",
  "Arrange delivery",
  OFFLINE_ORDER_MESSAGES.dispatchGroup,
  PRIVATE_CODE_MESSAGES.collectTitle,
  "Other",
] as const
export type DispatchGroup = (typeof DISPATCH_GROUPS)[number]

export function dispatchGroup(order: Order): DispatchGroup {
  const d = order.shippingAddress.delivery
  if (!d) return "Other"
  if (d.provider === "rider" || d.provider === "flat") return "Ibadan rider"
  if (d.provider === "gig" && d.mode === "home") return "GIG home delivery"
  if (d.provider === "gig" && d.fallback) return "GIG (fallback price)"
  if (d.provider === "gig") return "GIG terminal pickup"
  if (d.provider === "manual") return "Arrange delivery"
  if (d.provider === OFFLINE_DELIVERY_PROVIDER) return OFFLINE_ORDER_MESSAGES.dispatchGroup
  if (d.provider === COLLECT_DELIVERY.provider) return PRIVATE_CODE_MESSAGES.collectTitle
  return "Other"
}

function deliveryOption(order: Order): string {
  const d = order.shippingAddress.delivery
  if (!d) return order.shippingMethod ?? ""
  if (d.provider === "rider") return d.label ?? "Ibadan delivery"
  if (d.provider === "flat") return "Ibadan flat"
  if (d.provider === "gig" && d.mode === "home") return "GIG home delivery"
  if (d.provider === "gig" && d.fallback) return "GIG (fallback)"
  if (d.provider === "gig") return "GIG terminal pickup"
  if (d.provider === COLLECT_DELIVERY.provider) return PRIVATE_CODE_MESSAGES.collectTitle
  if (d.provider === OFFLINE_DELIVERY_PROVIDER) {
    return OFFLINE_DELIVERY_METHODS.find(m => m.value === d.method)?.label ?? d.method ?? ""
  }
  if (d.reason === "oyo_outside_ibadan") return "Arrange: Oyo outside Ibadan"
  if (d.reason === "gig_unavailable") return "Arrange: GIG unavailable"
  if (d.reason === "outside_nigeria") return "Arrange: outside Nigeria"
  return "Arrange after order"
}

/** Checkout fee; for arranged-after-order deliveries, the fee requested by link and whether it's paid. */
function deliveryFee(order: Order): string {
  const fr = order.shippingAddress.delivery?.feeRequest
  if (!fr) return String(order.shippingCost ?? 0)
  return `${fr.amountNgn} (${fr.status === "paid" ? "paid by link" : "link sent, not paid"})`
}

export const DISPATCH_COLUMNS = [
  "Group",
  "Reference",
  "Order date",
  "Customer",
  "Phone",
  "Email",
  "Address",
  "Apartment",
  "Area / town",
  "LGA",
  "State",
  "Delivery option",
  "GIG terminal",
  "Delivery fee (NGN)",
  "Free delivery (sale)",
  "Items",
  "Units",
  "Order total (NGN)",
  "Waybill",
  "Order status",
] as const

function row(order: Order): string[] {
  const a = order.shippingAddress
  const d = a.delivery
  const units = order.items.reduce((s, i) => s + i.quantity, 0)
  return [
    dispatchGroup(order),
    order.reference,
    order.createdAt.slice(0, 10),
    order.customer.name,
    a.phone ?? "",
    order.customer.email,
    a.address,
    a.apartment ?? "",
    d?.area && d.area !== "Other area in this LGA" ? d.area : a.city,
    d?.lga ?? "",
    a.state,
    deliveryOption(order),
    d?.serviceCentreName ? `${d.serviceCentreName}${d.address ? ` (${d.address})` : ""}` : "",
    deliveryFee(order),
    d?.free ? "Yes" : "",
    order.items.map(i => `${i.name} x${i.quantity}`).join("; "),
    String(units),
    String(order.total),
    d?.waybill ?? "",
    order.status,
  ]
}

function sortKey(order: Order): string[] {
  const a = order.shippingAddress
  const d = a.delivery
  return [
    String(DISPATCH_GROUPS.indexOf(dispatchGroup(order))).padStart(2, "0"),
    (d?.lga ?? "").toLowerCase(),
    a.state.toLowerCase(),
    (d?.area ?? a.city ?? "").toLowerCase(),
    (d?.serviceCentreName ?? "").toLowerCase(),
    order.createdAt,
  ]
}

/** Orders in dispatch order: by group, then route (LGA/state, area/terminal), then oldest first. */
export function sortForDispatch(orders: Order[]): Order[] {
  return [...orders].sort((x, y) => {
    const kx = sortKey(x)
    const ky = sortKey(y)
    for (let i = 0; i < kx.length; i++) {
      if (kx[i] !== ky[i]) return kx[i] < ky[i] ? -1 : 1
    }
    return 0
  })
}

/**
 * One CSV cell. Quotes when needed, and defuses spreadsheet formulas: a cell starting with
 * = + - @ (or a tab/CR) gets a leading apostrophe so Excel/Sheets show it as text.
 */
export function csvCell(value: string): string {
  let v = value ?? ""
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

/** The dispatch sheet as CSV text (UTF-8, with a BOM so Excel shows ₦ and accents). */
export function dispatchCsv(orders: Order[]): string {
  const lines = [DISPATCH_COLUMNS.map(csvCell).join(",")]
  for (const order of sortForDispatch(orders)) lines.push(row(order).map(csvCell).join(","))
  return "﻿" + lines.join("\r\n") + "\r\n"
}
