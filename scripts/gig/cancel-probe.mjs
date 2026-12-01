/**
 * Cancel a GIG shipment by waybill (staging ops utility).
 *
 *   npm run gig:cancel -- <waybill>
 *
 * POST /cancel/preshipment { Waybill, CancelReason }. Returns 200 (cancelled) or
 * 201 (a ReturnWaybill is issued if it was already picked up).
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const DEV_BASE = "https://dev-thirdpartynode.theagilitysystems.com"
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"

function parseEnv(path) {
  const out = {}
  const text = readFileSync(path, "utf8").replace(/^﻿/, "")
  for (const raw of text.split("\n")) {
    let s = raw.replace(/\r$/, "").trim()
    if (!s || s.startsWith("#")) continue
    if (s.startsWith("export ")) s = s.slice(7)
    const eq = s.indexOf("="); if (eq === -1) continue
    const k = s.slice(0, eq).trim()
    let v = s.slice(eq + 1).trim()
    if (v[0] === '"' || v[0] === "'") { const e = v.indexOf(v[0], 1); v = e > 0 ? v.slice(1, e) : v.slice(1) }
    else v = v.split(/\s+#/)[0].trim()
    out[k] = v
  }
  return out
}
const env = { ...parseEnv(resolve(process.cwd(), ".env")), ...process.env }
const base = (env.GIG_API_BASE_URL || DEV_BASE).replace(/\/+$/, "")
const waybill = process.argv[2]
if (!waybill) { console.error("Usage: node scripts/gig/cancel-probe.mjs <waybill>"); process.exit(1) }

const login = await (await fetch(`${base}/login`, {
  method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA },
  body: JSON.stringify({ email: env.GIG_API_USERNAME, password: env.GIG_API_PASSWORD }),
})).json()
const token = login.data?.["access-token"]
if (!token) { console.error("Login failed:", login.message); process.exit(1) }

const res = await fetch(`${base}/cancel/preshipment`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "User-Agent": UA, "access-token": token },
  body: JSON.stringify({ Waybill: waybill, CancelReason: "Staging integration test cleanup" }),
})
const json = await res.json().catch(() => null)
console.log("HTTP", res.status, "|", json?.message ?? "")
console.log("data:", JSON.stringify(json?.data))
