import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { readJsonObject, stringField, ValidationError } from "@/lib/api-guard"
import { SITE_HOLDING, holdingResponse } from "@/lib/holding"
import { PRIVATE_CODE_MESSAGES, isPrivateCode, normalizeEmail, privateCodeWords } from "@/lib/private-codes"

function invalid(message = "Invalid promo code.", status = 200) {
  return NextResponse.json({ valid: false, message }, { status })
}

export async function POST(request: Request) {
  // Holding page until launch: no orders or form posts from stale tabs (lib/holding.ts).
  if (SITE_HOLDING) return holdingResponse()
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`promo:${ip}`, 30, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const body = await readJsonObject(request, 1_000)
    const code = stringField(body, "code", 40, "Promo code").toUpperCase()
    if (!code) {
      return invalid("Enter a promo code.", 400)
    }

    const email = normalizeEmail(stringField(body, "email", 254, "Email"))

    const db = createAdminClient()
    if (!db) {
      console.error("[promo] SUPABASE_SERVICE_ROLE_KEY is not configured")
      return invalid("Could not validate promo.", 503)
    }

    const { data, error } = await db
      .from("promo_codes")
      .select("code, discount_pct, discount_ngn, max_uses, used_count, expires_at, is_active, assigned_email, allow_collect")
      .eq("code", code)
      .maybeSingle()

    if (error) {
      console.error("[promo] lookup:", error.message)
      return invalid("Could not validate promo.", 500)
    }
    if (!data) {
      return invalid()
    }

    // A private code belongs to one email and works once; the database decides its state.
    if (isPrivateCode(data)) {
      if (!email) return invalid(PRIVATE_CODE_MESSAGES.needEmail)
      const { data: status, error: statusError } = await db.rpc("private_code_status", {
        p_code: code,
        p_email: email,
      })
      if (statusError) {
        console.error("[promo] private_code_status:", statusError.message)
        return invalid("Could not validate promo.", 500)
      }
      const words = privateCodeWords(String(status))
      if (words) return invalid(words)
      return NextResponse.json({
        valid: true,
        code: data.code,
        kind: "private",
        collect: Boolean(data.allow_collect),
        discount_pct: data.discount_pct ?? 0,
        discount_ngn: data.discount_ngn ?? 0,
      })
    }

    if (!data.is_active) {
      return invalid()
    }
    if (data.expires_at && new Date(data.expires_at) < new Date()) {
      return invalid("This promo code has expired.")
    }
    if (data.max_uses != null && data.used_count >= data.max_uses) {
      return invalid("This promo code has reached its limit.")
    }

    const isReward = code.startsWith("RWD-")
    if (isReward) {
      // Reward codes only work for the account that redeemed them (same rule as /api/orders).
      const customer = await createClient("customer")
      const user = customer ? (await customer.auth.getUser()).data.user : null
      if (!user) return invalid("Sign in to use this rewards code.")
      const { data: redemption, error: redemptionError } = await db
        .from("reward_redemptions")
        .select("id")
        .eq("promo_code", code)
        .eq("user_id", user.id)
        .maybeSingle()
      if (redemptionError) {
        console.error("[promo] redemption lookup:", redemptionError.message)
        return invalid("Could not validate promo.", 500)
      }
      if (!redemption) return invalid()
    }

    return NextResponse.json({
      valid: true,
      code: data.code,
      kind: isReward ? "reward" : "promo",
      discount_pct: data.discount_pct ?? 0,
      discount_ngn: data.discount_ngn ?? 0,
    })
  } catch (err) {
    if (err instanceof ValidationError) return invalid(err.message, 400)
    console.error("[promo]", err)
    return invalid("Could not validate promo.", 500)
  }
}
