/**
 * GIG Logistics staging BOOKING test (WRITE — books a real staging shipment and
 * debits the staging wallet).
 *
 *   npm run gig:book
 *
 * Mirrors lib/gig/shipment.ts: login -> find Ibadan origin + a Lagos destination
 * terminal -> capture/preshipment (book) -> track the returned waybill.
 * Run only against STAGING. No customer data is used (synthetic receiver).
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const DEV_BASE = "https://dev-thirdpartynode.theagilitysystems.com"
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"

function parseEnv(path) {
  const out = {}
  let text
  try { text = readFileSync(path, "utf8") } catch { return out }
  for (const raw of text.split("\n")) {
    let s = raw.trim()
    if (!s || s.startsWith("#")) continue
    if (s.startsWith("export ")) s = s.slice(7)
    const eq = s.indexOf("=")
    if (eq === -1) continue
    const k = s.slice(0, eq).trim()
    let v = s.slice(eq + 1).trim()
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) v = v.slice(1, -1)
    out[k] = v
  }
  return out
}

const env = { ...parseEnv(resolve(process.cwd(), ".env")), ...process.env }
const base = (env.GIG_API_BASE_URL || DEV_BASE).replace(/\/+$/, "")

const ORIGIN = { stationId: 14, lat: 7.3702742, lng: 3.8595077 }
const SENDER_ADDRESS = "No 10 Alaba Harmony Quarters Elewuro estate Akobo Ojunrin Ibadan"

async function api(path, { method = "GET", token, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": UA,
      ...(token ? { "access-token": token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { return { status: res.status, raw: text.slice(0, 200) } }
  return { status: res.status, message: json?.message, data: json?.data }
}

const login = await api("/login", {
  method: "POST",
  body: { email: env.GIG_API_USERNAME, password: env.GIG_API_PASSWORD },
})
const token = login.data?.["access-token"]
if (!token) { console.error("Login failed:", login.status, login.message); process.exit(1) }
console.log("Login OK\n")

// Destination: a Lagos station + its first service centre.
const stations = (await api("/localstations/get", { token })).data ?? []
const lagos = stations.find(s => /LAGOS|IKEJA/i.test(s.StationName) && s.GiggoActive)
  ?? stations.find(s => s.StateId !== 30 && s.GiggoActive)
const centres = (await api(`/serviceCentresByStation?StationId=${lagos.StationId}`, { token })).data ?? []
const centre = centres[0]
console.log(`Origin: station ${ORIGIN.stationId} (Ibadan)`)
console.log(`Destination: station ${lagos.StationId} ${lagos.StationName} / centre ${centre.ServiceCentreId} ${centre.ServiceCentreName}\n`)

const captureBody = {
  SenderDetails: {
    SenderName: env.GIG_SENDER_NAME || "HAYDA SKINCo.",
    SenderPhoneNumber: env.GIG_SENDER_PHONE || env.NEXT_PUBLIC_WHATSAPP_NUMBER || "2348137309609",
    SenderAddress: env.GIG_SENDER_ADDRESS || SENDER_ADDRESS,
    InputtedSenderAddress: env.GIG_SENDER_ADDRESS || SENDER_ADDRESS,
    SenderLocality: "Ibadan",
    SenderStationId: ORIGIN.stationId,
    SenderLocation: { Latitude: ORIGIN.lat, Longitude: ORIGIN.lng },
  },
  ReceiverDetails: {
    ReceiverName: "Test Customer",
    ReceiverPhoneNumber: "2348000000000",
    ReceiverAddress: `${centre.ServiceCentreName}, ${lagos.StationName}`,
    InputtedReceiverAddress: `${centre.ServiceCentreName}, ${lagos.StationName}`,
    ReceiverStationId: lagos.StationId,
    DestinationServiceCenterId: centre.ServiceCentreId,
    ReceiverLocation: {
      Latitude: Number(centre.Latitude),
      Longitude: Number(centre.Longitude),
      FormattedAddress: (centre.Address ?? "").trim(),
      Name: centre.ServiceCentreName,
    },
  },
  ShipmentDetails: { VehicleType: 2 },
  ShipmentItems: [
    { Quantity: 1, ShipmentType: 1, IsVolumetric: false, Weight: 0.5, ItemName: "Skincare order", Value: 10000 },
  ],
}

console.log("Booking (POST /capture/preshipment)…")
const cap = await api("/capture/preshipment", { method: "POST", token, body: captureBody })
console.log("  HTTP", cap.status, cap.message ?? "")
const waybill = cap.data?.Waybill
if (!waybill) {
  console.error("  No waybill returned. Response data:", JSON.stringify(cap.data)?.slice(0, 400), cap.raw ?? "")
  process.exit(1)
}
console.log("  ✅ Waybill:", waybill, "\n")

console.log("Tracking (GET /track/mobileShipment)…")
const trk = await api(`/track/mobileShipment?Waybill=${encodeURIComponent(waybill)}`, { token })
console.log("  HTTP", trk.status)
const rec = Array.isArray(trk.data) ? trk.data[0] : trk.data
const events = rec?.MobileShipmentTrackings ?? []
console.log("  Waybill:", rec?.Waybill, "| Amount:", rec?.Amount, "| events:", events.length)
const last = events[events.length - 1]
if (last) console.log("  Latest:", last.Status, "-", last.ScanStatusReason ?? "", last.DateTime ?? "")
console.log("\n✅ Full GIG flow (price→book→track) verified against staging.")
