/**
 * GIG Logistics third-party API client (server-only).
 *
 * Auth model (verified from https://gig-logistics.readme.io/reference/post_login):
 *   POST /login  { email, password }  -> { success, data: { data: { "access-token": <JWT>, ... } } }
 * The JWT is reused on later calls via the apiKey header "access-token" (verified
 * from the endpoint schemas; confirmed against staging via scripts/gig/probe.mjs).
 *
 * Hosts (from the docs; confirm with GIG which is really sandbox vs prod):
 *   dev  https://dev-thirdpartynode.theagilitysystems.com
 *   prod https://thirdpartynode.theagilitysystems.com
 *
 * NOTE: the dev host sits behind Cloudflare, which returns "error code: 1010"
 * (HTTP 403) to some non-browser clients (Python urllib was blocked; curl was
 * not). We send a browser-like User-Agent so server-side fetch (undici) is not
 * blocked the same way. If 1010 still appears, the UA / TLS fingerprint is the
 * cause, not the credentials.
 */

const DEV_BASE = "https://dev-thirdpartynode.theagilitysystems.com"
const PROD_BASE = "https://thirdpartynode.theagilitysystems.com"

// Browser-like UA to avoid Cloudflare 1010 blocks on non-browser clients.
const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"

// Verified from the endpoint schemas: secured operations use an apiKey header
// named "access-token" carrying the raw JWT (NOT "Authorization: Bearer").
const TOKEN_HEADER = "access-token"
const tokenValue = (t: string) => t

export function gigBaseUrl() {
  const explicit = process.env.GIG_API_BASE_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, "")
  // Default to the production host only when explicitly in production.
  return process.env.NODE_ENV === "production" ? PROD_BASE : DEV_BASE
}

export function isGigConfigured() {
  return Boolean(
    process.env.GIG_API_USERNAME?.trim() && process.env.GIG_API_PASSWORD?.trim(),
  )
}

/**
 * GIG uses one uniform envelope for success AND error (verified against staging,
 * which differs from the published docs — there is no `success` field and the
 * payload is nested ONCE, not twice):
 *   { status: number, message: string, apiId: string, data: <payload> }
 * HTTP status (and the mirrored `status` field) indicates success/failure.
 */
type GigEnvelope<T> = {
  status?: number
  message?: string
  apiId?: string
  data?: T
}

export class GigApiError extends Error {
  status: number
  apiId?: string
  constructor(message: string, status: number, apiId?: string) {
    super(message)
    this.name = "GigApiError"
    this.status = status
    this.apiId = apiId
  }
}

// Module-level token cache. Fine for a single server instance; a multi-instance
// deploy will just log in per instance, which is acceptable (token lives ~days).
let cachedToken: { token: string; expiresAt: number } | null = null

/** Decode a JWT's `exp` (seconds since epoch) without verifying the signature. */
function jwtExpMs(token: string): number | null {
  try {
    const payload = token.split(".")[1]
    if (!payload) return null
    const json = Buffer.from(
      payload.replace(/-/g, "+").replace(/_/g, "/"),
      "base64",
    ).toString("utf8")
    const exp = JSON.parse(json)?.exp
    return typeof exp === "number" ? exp * 1000 : null
  } catch {
    return null
  }
}

async function requestLogin(): Promise<string> {
  const email = process.env.GIG_API_USERNAME
  const password = process.env.GIG_API_PASSWORD
  if (!email || !password) {
    throw new Error("GIG_API_USERNAME / GIG_API_PASSWORD are not set")
  }

  const res = await fetch(`${gigBaseUrl()}/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": BROWSER_UA,
    },
    body: JSON.stringify({ email, password }),
    cache: "no-store",
  })

  const text = await res.text()
  let json: GigEnvelope<Record<string, unknown>> | null = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // Non-JSON (e.g. Cloudflare "error code: 1010" HTML/text)
    throw new GigApiError(
      `GIG login returned non-JSON (${res.status}): ${text.slice(0, 120)}`,
      res.status,
    )
  }

  if (!res.ok) {
    throw new GigApiError(json?.message ?? "GIG login failed", res.status, json?.apiId)
  }

  const token = json?.data?.["access-token"] as string | undefined
  if (!token) {
    throw new GigApiError("GIG login succeeded but no access-token in response", res.status)
  }

  const exp = jwtExpMs(token)
  // Refresh a minute early; if exp is unknown, cache for 1 hour to be safe.
  const expiresAt = exp ? exp - 60_000 : Date.now() + 60 * 60_000
  cachedToken = { token, expiresAt }
  return token
}

/** Return a valid token, logging in (or re-using the cache) as needed. */
export async function getGigToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token
  }
  return requestLogin()
}

/**
 * Authenticated JSON request to a GIG endpoint. Parses the nested success
 * envelope and returns the inner `data.data` payload. Retries once on 401 with
 * a fresh token.
 */
export async function gigFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; query?: Record<string, string | number> } = {},
  _retried = false,
): Promise<T> {
  const token = await getGigToken()

  const url = new URL(`${gigBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`)
  for (const [k, v] of Object.entries(init.query ?? {})) {
    url.searchParams.set(k, String(v))
  }

  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": BROWSER_UA,
      [TOKEN_HEADER]: tokenValue(token),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  })

  // Token expired/invalid: refresh once and retry.
  if (res.status === 401 && !_retried) {
    await getGigToken(true)
    return gigFetch<T>(path, init, true)
  }

  const text = await res.text()
  let json: GigEnvelope<T> | null = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    throw new GigApiError(
      `GIG ${path} returned non-JSON (${res.status}): ${text.slice(0, 120)}`,
      res.status,
    )
  }

  if (!res.ok) {
    throw new GigApiError(json?.message ?? `GIG ${path} failed`, res.status, json?.apiId)
  }

  return json?.data as T
}
