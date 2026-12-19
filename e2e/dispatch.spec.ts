import { test, expect } from "@playwright/test"
import { DISPATCH_COLUMNS, csvCell, dispatchCsv, dispatchGroup, sortForDispatch } from "../lib/dispatch"
import type { DeliveryInfo, Order } from "../lib/orders"
import { OFFLINE_DELIVERY_METHODS, OFFLINE_DELIVERY_PROVIDER, OFFLINE_ORDER_MESSAGES } from "../lib/offline-order"

/** Dispatch sheet (lib/dispatch.ts): pure, no browser. Synthetic orders only. */

let seq = 0
function order(delivery: DeliveryInfo | undefined, over: Partial<Order> = {}, city = "Ibadan", state = "Oyo"): Order {
  seq += 1
  return {
    id: `id-${seq}`,
    reference: `HAY-${seq}`,
    customer: { id: "c", name: "Test Customer", email: "test@example.com", initials: "TC" },
    items: [{ productId: "p", name: "Serum", image: "", category: "serum", price: 10_000, quantity: 2 }],
    shippingAddress: {
      firstName: "Test",
      lastName: "Customer",
      address: "1 Test Street",
      city,
      state,
      zip: "",
      country: "Nigeria",
      phone: "08000000000",
      delivery,
    },
    shippingMethod: "",
    shippingCost: 3000,
    subtotal: 20_000,
    tax: 1500,
    total: 24_500,
    status: "processing",
    paymentStatus: "paid",
    paymentMethod: "card",
    createdAt: `2026-12-0${(seq % 9) + 1}T10:00:00.000Z`,
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...over,
  }
}

const rider = (lga: string, area: string): DeliveryInfo => ({ provider: "rider", zone: "ibadan", lga, area, label: "Ibadan delivery" })
const terminal = (centre: string): DeliveryInfo => ({ provider: "gig", zone: "gig", serviceCentreName: centre, address: "Terminal road" })

test("groups orders the way they leave the shop", () => {
  expect(dispatchGroup(order(rider("Ibadan North", "Bodija")))).toBe("Ibadan rider")
  expect(dispatchGroup(order({ provider: "flat", zone: "ibadan_flat" }))).toBe("Ibadan rider")
  expect(dispatchGroup(order({ provider: "gig", zone: "gig", mode: "home" }))).toBe("GIG home delivery")
  expect(dispatchGroup(order(terminal("Ikeja")))).toBe("GIG terminal pickup")
  expect(dispatchGroup(order({ provider: "gig", zone: "gig", fallback: true }))).toBe("GIG (fallback price)")
  expect(dispatchGroup(order({ provider: "manual", zone: "manual", reason: "oyo_outside_ibadan" }))).toBe("Arrange delivery")
  expect(dispatchGroup(order(undefined))).toBe("Other")
})

test("an order the owner recorded has its own group and shows its delivery method", () => {
  const recorded = order({ provider: OFFLINE_DELIVERY_PROVIDER, method: "rider", feeNgn: 2000, needsQuote: false })
  const group = dispatchGroup(recorded)
  expect(group).toBe(OFFLINE_ORDER_MESSAGES.dispatchGroup)
  expect(group).toBe("Recorded by owner")
  const rows = dispatchCsv([recorded]).slice(1).trimEnd().split("\r\n")
  const cols = rows[1].split(",")
  expect(cols[DISPATCH_COLUMNS.indexOf("Group")]).toBe(group)
  const label = OFFLINE_DELIVERY_METHODS.find(m => m.value === "rider")!.label
  expect(cols[DISPATCH_COLUMNS.indexOf("Delivery option")]).toBe(label)
})

test("sorts by group, then route (LGA, state, area/terminal), then oldest first", () => {
  const a = order(terminal("Ikeja"), {}, "Ikeja", "Lagos")
  const b = order(rider("Ido", "Apete"))
  const c = order(rider("Akinyele", "Moniya"))
  const d = order({ provider: "manual", zone: "manual" }, {}, "Ogbomoso")
  const e = order(rider("Akinyele", "Ojoo"), { createdAt: "2026-11-01T00:00:00.000Z" })
  const sorted = sortForDispatch([a, b, c, d, e]).map(o => o.reference)
  expect(sorted).toEqual([c.reference, e.reference, b.reference, a.reference, d.reference])
})

test("CSV cells: quoting, and spreadsheet formulas are defused", () => {
  expect(csvCell("plain")).toBe("plain")
  expect(csvCell("a, b")).toBe('"a, b"')
  expect(csvCell('say "hi"')).toBe('"say ""hi"""')
  expect(csvCell("line\nbreak")).toBe('"line\nbreak"')
  expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"")
  expect(csvCell("+234 800")).toBe("'+234 800")
  expect(csvCell("@cmd")).toBe("'@cmd")
  expect(csvCell("-1")).toBe("'-1")
})

test("dispatch CSV: BOM, header, one row per order, Ibadan area and free flag", () => {
  const free = order({ ...rider("Egbeda", "Ejioku"), free: true }, { shippingCost: 0 })
  const other = order({ ...rider("Ona Ara", "Other area in this LGA") }, {}, "Akanran")
  const csv = dispatchCsv([free, other])
  expect(csv.startsWith("﻿")).toBe(true)
  const lines = csv.slice(1).trimEnd().split("\r\n")
  expect(lines[0]).toBe(DISPATCH_COLUMNS.join(","))
  expect(lines).toHaveLength(3)
  const cols = (line: string) => line.split(",")
  const area = DISPATCH_COLUMNS.indexOf("Area / town")
  const freeCol = DISPATCH_COLUMNS.indexOf("Free delivery (sale)")
  const byRef = Object.fromEntries(lines.slice(1).map(l => [cols(l)[1], cols(l)]))
  expect(byRef[free.reference][area]).toBe("Ejioku")
  expect(byRef[free.reference][freeCol]).toBe("Yes")
  // "Other area in this LGA" falls back to the town the customer typed.
  expect(byRef[other.reference][area]).toBe("Akanran")
})
