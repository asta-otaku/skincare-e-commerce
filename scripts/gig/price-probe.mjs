/**
 * GIG Logistics staging PRICE probe (read-only — no shipment is created).
 *
 *   npm run gig:price
 *
 * Prices a sample small skincare parcel from Ibadan (StationId 14) to a sample
 * out-of-state destination, trying both PickUpOptions values so we can see what
 * 0 vs 1 mean and what GrandTotal comes back. Nothing is booked.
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

async function login() {
  const res = await fetch(`${base}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA },
    body: JSON.stringify({ email: env.GIG_API_USERNAME, password: env.GIG_API_PASSWORD }),
  })
  const json = await res.json()
  const token = json?.data?.["access-token"]
  if (!token) throw new Error(`login failed (${res.status}): ${json?.message}`)
  return token
}

async function get(path, token) {
  const res = await fetch(`${base}${path}`, {
    headers: { Accept: "application/json", "User-Agent": UA, "access-token": token },
  })
  const json = await res.json().catch(() => null)
  return json?.data
}

const token = await login()

// Sender: Ibadan service centre "IBADAN 1 (Ring Road)".
const ibCentres = await get("/serviceCentresByStation?StationId=14", token)
const sender = (ibCentres ?? []).find(c => /ring road/i.test(c.ServiceCentreName)) ?? ibCentres?.[0]

// Receiver: pick a Lagos station, then one of its service centres.
const stations = await get("/localstations/get", token)
const lagos = (stations ?? []).find(s => /LAGOS|IKEJA/i.test(s.StationName) && s.GiggoActive)
  ?? (stations ?? []).find(s => s.StateId !== 30 && s.GiggoActive)
const rxCentres = await get(`/serviceCentresByStation?StationId=${lagos.StationId}`, token)
const receiver = rxCentres?.[0]

console.log(`Sender:   station 14 / centre ${sender.ServiceCentreId} ${sender.ServiceCentreName} (${sender.Latitude},${sender.Longitude})`)
console.log(`Receiver: station ${lagos.StationId} ${lagos.StationName} / centre ${receiver.ServiceCentreId} ${receiver.ServiceCentreName} (${receiver.Latitude},${receiver.Longitude})\n`)

async function price(pickUpOptions) {
  const body = {
    SenderStationId: 14,
    ReceiverStationId: lagos.StationId,
    SenderLocation: { Latitude: Number(sender.Latitude), Longitude: Number(sender.Longitude) },
    ReceiverLocation: { Latitude: Number(receiver.Latitude), Longitude: Number(receiver.Longitude) },
    PickUpOptions: pickUpOptions,
    VehicleType: 2,
    ShipmentItems: [
      { Quantity: 1, ShipmentType: 1, ItemName: "Skincare", Description: "Serum", Value: 10000, Weight: 0.5, IsVolumetric: false },
    ],
  }
  const res = await fetch(`${base}/price/v3`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA, "access-token": token },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { return { status: res.status, raw: text.slice(0, 200) } }
  let p = json?.data
  if (p && p.data !== undefined) p = p.data
  return { status: res.status, message: json?.message, p }
}

for (const opt of [0, 1]) {
  const r = await price(opt)
  console.log(`PickUpOptions=${opt} -> HTTP ${r.status} ${r.message ?? ""}`)
  if (r.p) {
    console.log(`  GrandTotal=${r.p.GrandTotal} DeliveryPrice=${r.p.DeliveryPrice} DeliveryOptionPrice=${r.p.DeliveryOptionPrice} Vat=${r.p.Vat} Discount=${r.p.Discount} Insurance=${r.p.InsurancePrice} Surcharge=${r.p.SurchargeFee}`)
  } else if (r.raw) {
    console.log("  raw:", r.raw)
  }
}
