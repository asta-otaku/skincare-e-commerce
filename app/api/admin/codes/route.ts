import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  EMAIL_RE,
  ValidationError,
  errorResponse,
  jsonError,
  readJsonObject,
  stringField,
} from "@/lib/api-guard"
import {
  PRIVATE_CODE_MESSAGES as M,
  makePrivateCode,
  normalizeEmail,
  type PrivateCodeRow,
} from "@/lib/private-codes"

const MAX_NGN = 100_000_000
const MAX_TRIES = 5
const UNIQUE_VIOLATION = "23505"

/** The last day, to the end of that day in Nigeria (UTC+1). */
function expiryFrom(value: string): string | null {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ValidationError(M.enterExpiry)
  const at = new Date(`${value}T23:59:59+01:00`)
  if (Number.isNaN(at.getTime())) throw new ValidationError(M.enterExpiry)
  return at.toISOString()
}

function parseBody(raw: Record<string, unknown>) {
  const email = normalizeEmail(stringField(raw, "email", 254, "Email"))
  if (!email || !EMAIL_RE.test(email)) throw new ValidationError(M.enterEmail)

  const pct = raw.discountPct == null || raw.discountPct === "" ? null : Number(raw.discountPct)
  const ngn = raw.discountNgn == null || raw.discountNgn === "" ? null : Number(raw.discountNgn)
  const pctOk = pct !== null && Number.isInteger(pct) && pct >= 1 && pct <= 100
  const ngnOk = ngn !== null && Number.isInteger(ngn) && ngn >= 1 && ngn <= MAX_NGN
  // Exactly one kind of discount, as the table requires.
  if (pctOk === ngnOk || (pct !== null && ngn !== null)) throw new ValidationError(M.enterDiscount)

  return {
    email,
    label: stringField(raw, "label", 120, "Label"),
    discountPct: pctOk ? pct : null,
    discountNgn: ngnOk ? ngn : null,
    allowCollect: raw.allowCollect === true,
    expiresAt: expiryFrom(stringField(raw, "expiresOn", 10, "Last day")),
  }
}

/** Owner's list: every private code with its state (decided in the database). */
export async function GET(request: Request) {
  try {
    const guard = await requireStoreRole(request, { fullAdminOnly: true, checkOrigin: false })
    if (guard instanceof Response) return guard

    const db = createAdminClient()
    if (!db) return jsonError(M.unavailable, 503)

    const { data, error } = await db.rpc("list_private_codes")
    if (error) {
      console.error("[admin-codes] list:", error.message)
      return jsonError(M.loadFailed, 500)
    }
    return NextResponse.json({ codes: (data ?? []) as PrivateCodeRow[] })
  } catch (err) {
    return errorResponse("admin-codes", err, M.loadFailed)
  }
}

/** Makes a code for one person. */
export async function POST(request: Request) {
  try {
    const guard = await requireStoreRole(request, { fullAdminOnly: true, checkOrigin: true })
    if (guard instanceof Response) return guard

    const body = parseBody(await readJsonObject(request, 2_000))

    const db = createAdminClient()
    if (!db) return jsonError(M.unavailable, 503)

    for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
      const code = makePrivateCode()
      const { error } = await db.from("promo_codes").insert({
        code,
        discount_pct: body.discountPct,
        discount_ngn: body.discountNgn,
        max_uses: 1,
        expires_at: body.expiresAt,
        assigned_email: body.email,
        label: body.label || null,
        allow_collect: body.allowCollect,
        created_by: guard.userId,
      })
      if (!error) return NextResponse.json({ code })
      if (error.code !== UNIQUE_VIOLATION) {
        console.error("[admin-codes] insert:", error.message)
        return jsonError(M.saveFailed, 500)
      }
    }
    console.error("[admin-codes] no free code after", MAX_TRIES, "tries")
    return jsonError(M.saveFailed, 500)
  } catch (err) {
    return errorResponse("admin-codes", err, M.saveFailed)
  }
}

/** Turns a code off, if it has not been used. Never touches a public promo code. */
export async function PATCH(request: Request) {
  try {
    const guard = await requireStoreRole(request, { fullAdminOnly: true, checkOrigin: true })
    if (guard instanceof Response) return guard

    const raw = await readJsonObject(request, 1_000)
    const code = stringField(raw, "code", 40, "Code").toUpperCase()
    if (!code) throw new ValidationError(M.turnOffRefused)

    const db = createAdminClient()
    if (!db) return jsonError(M.unavailable, 503)

    const { data, error } = await db
      .from("promo_codes")
      .update({ is_active: false })
      .eq("code", code)
      .eq("used_count", 0)
      .not("assigned_email", "is", null)
      .select("claimed_order_reference")
    if (error) {
      console.error("[admin-codes] turn off:", error.message)
      return jsonError(M.saveFailed, 500)
    }
    if (!data?.length) return jsonError(M.turnOffRefused, 409)

    // An order that holds the code keeps its discount, so say which one. A claim with no order
    // behind it is not an order.
    let claimedOrderReference: string | null = null
    const reference = data[0].claimed_order_reference as string | null
    if (reference) {
      const { data: order } = await db.from("orders").select("reference").eq("reference", reference).maybeSingle()
      if (order) claimedOrderReference = reference
    }
    return NextResponse.json({ turnedOff: true, claimedOrderReference })
  } catch (err) {
    return errorResponse("admin-codes", err, M.saveFailed)
  }
}
