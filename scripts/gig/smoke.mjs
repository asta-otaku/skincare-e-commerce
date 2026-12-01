/**
 * GIG Logistics staging smoke test.
 *
 *   npm run gig:smoke
 *
 * Reads GIG_API_USERNAME / GIG_API_PASSWORD (and optional GIG_API_BASE_URL)
 * from .env, logs in against the GIG third-party API, and prints the response
 * shape with the access token REDACTED. Use this to confirm the credentials and
 * host work before wiring the integration into checkout.
 *
 * Secrets are never printed. The access token is shown only as its length and
 * decoded expiry (days), never its value.
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const DEV_BASE = "https://dev-thirdpartynode.theagilitysystems.com"
const PROD_BASE = "https://thirdpartynode.theagilitysystems.com"
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"

// Tolerant .env parser (shell cannot source this file; a value with "\n" breaks it).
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

function redact(o) {
  const SECRET = ["token", "claim", "password"]
  if (Array.isArray(o)) return o.slice(0, 3).map(redact)
  if (o && typeof o === "object") {
    const r = {}
    for (const [k, v] of Object.entries(o)) {
      r[k] = SECRET.some(s => k.toLowerCase().includes(s))
        ? `<redacted len=${String(v).length}>`
        : redact(v)
    }
    return r
  }
  if (typeof o === "string" && o.length > 80) return `${o.slice(0, 80)}...(${o.length} chars)`
  return o
}

function jwtExpDays(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString("utf8"))
    if (!payload.exp) return null
    return ((payload.exp * 1000 - Date.now()) / 86_400_000).toFixed(1)
  } catch {
    return null
  }
}

const env = { ...parseEnv(resolve(process.cwd(), ".env")), ...process.env }
const email = env.GIG_API_USERNAME
const password = env.GIG_API_PASSWORD
const base = (env.GIG_API_BASE_URL || DEV_BASE).replace(/\/+$/, "")

console.log("host:", base, base === PROD_BASE ? "(PRODUCTION)" : "")
console.log("GIG_API_USERNAME set:", Boolean(email))
console.log("GIG_API_PASSWORD set:", Boolean(password))
if (!email || !password) {
  console.error("\nMissing credentials in .env. Add GIG_API_USERNAME and GIG_API_PASSWORD.")
  process.exit(1)
}

const res = await fetch(`${base}/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA },
  body: JSON.stringify({ email, password }),
})

const text = await res.text()
console.log("\nHTTP status:", res.status)
let json
try {
  json = JSON.parse(text)
} catch {
  console.error("Non-JSON response (first 300 chars):", text.slice(0, 300))
  console.error("\nIf this is 'error code: 1010', Cloudflare is blocking the client (UA/TLS).")
  process.exit(1)
}

const token = json?.data?.["access-token"]
console.log("\n--- response shape (secrets redacted) ---")
console.log(JSON.stringify(redact(json), null, 2))

if (token) {
  console.log("\n✅ Login OK. Token length:", token.length, "| expires in ~", jwtExpDays(token), "days")
} else {
  console.log("\n❌ No access-token in response — login failed.")
  process.exit(1)
}
