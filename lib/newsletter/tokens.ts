import { getSiteUrl } from "@/lib/site"

/** 32 random bytes as 64 hex characters. The database default makes the same shape (038_newsletter.sql). */
const TOKEN_RE = /^[0-9a-f]{64}$/

export function createUnsubscribeToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")
}

export function isUnsubscribeToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_RE.test(value)
}

/** The page people land on from the email footer: shows a button, changes nothing by itself. */
export function unsubscribePageUrl(token: string): string {
  return `${getSiteUrl()}/unsubscribe?t=${token}`
}

/** The one-click target for mail apps (RFC 8058): they POST here without opening a page. */
export function unsubscribeApiUrl(token: string): string {
  return `${getSiteUrl()}/api/newsletter/unsubscribe?t=${token}`
}

/** Headers every newsletter email carries. */
export function unsubscribeHeaders(token: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${unsubscribeApiUrl(token)}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}
