/**
 * GIG Logistics staging probe (read-only).
 *
 *   npm run gig:probe
 *
 * Logs in, then calls read-only geo endpoints to:
 *   1. confirm the "access-token" auth header works on a protected endpoint,
 *   2. find the Ibadan origin station (StationId) and Oyo StateId,
 *   3. list service centres for that station (terminal-pickup destinations).
 *
 * No shipments are created. No secrets are printed.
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
  try {
    text = readFileSync(path, "utf8")
  } catch {
    return out
  }
  for (const raw of text.split("\n")) {
    let s = raw.trim()
    if (!s || s.startsWith("#")) continue
    if (s.startsWith("export ")) s = s.slice(7)
    const eq = s.indexOf("=")
    if (eq === -1) continue
    const k = s.slice(0, eq).trim()
    let v = s.slice(eq + 1).trim()
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) {
      v = v.slice(1, -1)
    }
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

// Returns the parsed JSON plus the unwrapped payload, handling single- vs
// double-nested `data` so we can see which GIG actually uses per endpoint.
async function call(path, token) {
  const res = await fetch(`${base}${path}`, {
    headers: { Accept: "application/json", "User-Agent": UA, "access-token": token },
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    return { status: res.status, raw: text.slice(0, 200) }
  }
  let payload = json?.data
  if (payload && !Array.isArray(payload) && payload.data !== undefined) payload = payload.data
  return { status: res.status, message: json?.message, payload, nested: json?.data?.data !== undefined }
}

const token = await login()
console.log("Login OK (token len", token.length + ")\n")

// 1 + 2: Local stations
const stations = await call("/localstations/get", token)
console.log("GET /localstations/get ->", stations.status, "| double-nested data:", stations.nested)
if (Array.isArray(stations.payload)) {
  console.log("  station count:", stations.payload.length)
  const match = stations.payload.filter(s =>
    /IBADAN|OYO/i.test(`${s.StationName} ${s.StateName ?? ""}`),
  )
  console.log("  IBADAN/OYO matches:")
  for (const s of match) {
    console.log(
      `    StationId=${s.StationId} name=${s.StationName} StateId=${s.StateId} state=${s.StateName}` +
        ` pickupPrice=${s.StationPickupPrice} giggo=${s.GiggoActive}`,
    )
  }
  console.log("  sample (first 3):", stations.payload.slice(0, 3).map(s => `${s.StationId}:${s.StationName}`).join(", "))

  // 3: service centres for the first Ibadan station found
  const ibadan = match.find(s => /IBADAN/i.test(s.StationName)) ?? match[0]
  if (ibadan) {
    const sc = await call(`/serviceCentresByStation?StationId=${ibadan.StationId}`, token)
    console.log(`\nGET /serviceCentresByStation?StationId=${ibadan.StationId} ->`, sc.status, "| double-nested:", sc.nested)
    if (Array.isArray(sc.payload)) {
      console.log("  service centres:", sc.payload.length)
      for (const c of sc.payload.slice(0, 8)) {
        console.log(`    ServiceCentreId=${c.ServiceCentreId} name=${c.ServiceCentreName} lat=${c.Latitude} lng=${c.Longitude}`)
      }
    } else {
      console.log("  payload:", JSON.stringify(sc.payload)?.slice(0, 300))
    }
  }
} else {
  console.log("  unexpected payload:", JSON.stringify(stations.payload)?.slice(0, 300), stations.raw ?? "")
}
