import { SITE_HOLDING, holdingResponse } from "@/lib/holding"
import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import type { SupabaseClient } from "@supabase/supabase-js"
import {
  generateOrderReference,
  initializeTransaction,
  isPaystackConfigured,
  allowMockCheckout,
} from "@/lib/paystack"
import type { DeliveryInfo, PaymentMethod } from "@/lib/orders"
import { sendDirectOrderSavedEmail } from "@/lib/email/order"
import { loadPricingRows, priceOrderLines } from "@/lib/order-pricing"
import { type CheckoutItem } from "@/lib/supabase/orders"
import { isGigConfigured, GigApiError } from "@/lib/gig/client"
import {
  GIG_HOME_OPTION,
  parseGigOptionId,
  priceGigHomeDelivery,
  priceGigTerminalOption,
} from "@/lib/gig/shipping"
import { gigStateIdByName } from "@/lib/delivery/zones"
import { approxNigeriaLocation } from "@/lib/delivery/geo"
import { getDeliverySettings } from "@/lib/delivery/settings-server"
import { OTHER_AREA } from "@/lib/delivery/settings"
import {
  GIG_FALLBACK_OPTION,
  findIbadanLga,
  gigFallbackFee,
  ibadanOptions,
  isFreeDelivery,
  isNigeria,
  manualQualifiesForFree,
  resolveZone,
} from "@/lib/delivery/rules"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { getSiteUrl } from "@/lib/site"
import {
  COLLECT_DELIVERY,
  COLLECT_OPTION_ID,
  DIRECT_PAYMENT_METHOD,
  checkPrivateCodeUse,
  normalizeEmail,
  privateCodeWords,
} from "@/lib/private-codes"
import {
  EMAIL_RE,
  ValidationError,
  errorResponse,
  jsonError,
  readJsonObject,
  stringField,
} from "@/lib/api-guard"

type Shipping = {
  firstName: string
  lastName: string
  email: string
  phone: string
  address: string
  apartment: string
  city: string
  state: string
  zip: string
  country: string
  /** Oyo State only: the Ibadan LGA (or "Elsewhere in Oyo State") and area chosen. */
  lga: string
  area: string
  shippingMethod: "standard" | "express"
}

type Body = {
  items: CheckoutItem[]
  shipping: Shipping
  paymentMethod: PaymentMethod
  promoCodes: string[]
  /**
   * Chosen delivery option: "ibadan:sale" | "ibadan:standard" | "ibadan:express",
   * a GIG terminal "gig:4:540", or "gig:fallback". Null for the manual zone.
   */
  deliveryOptionId: string | null
}

const MAX_LINES = 50
const MAX_QTY = 999
// Cash and POS are recorded by the owner only (/api/admin/orders/create); checkout never takes them.
// Paying directly is allowed only with a private code (checked in POST).
const CHECKOUT_PAYMENT_METHODS = [
  "card",
  "bank_transfer",
  "ussd",
  "mobile_money",
  DIRECT_PAYMENT_METHOD,
] as const satisfies readonly PaymentMethod[]
const MAX_PROMO_CODES = 2

const PROMO_STACKING_ERROR =
  "Only one promo code and one rewards code can be used per order. Remove the extra code and try again."
const CODE_CHECK_FAILED = "We couldn’t check your code just now. Please try again."

function isRewardCode(code: string) {
  return code.startsWith("RWD-")
}

/** Validate and normalise the checkout payload. Prices from the client are ignored. */
function parseBody(raw: Record<string, unknown>): Body {
  if (!Array.isArray(raw.items)) throw new ValidationError("Cart is empty.")
  if (raw.items.length === 0) throw new ValidationError("Cart is empty.")
  if (raw.items.length > MAX_LINES) {
    throw new ValidationError(`A single order can hold at most ${MAX_LINES} different items.`)
  }

  const items: CheckoutItem[] = raw.items.map(entry => {
    if (!entry || typeof entry !== "object") throw new ValidationError("Invalid cart line.")
    const line = entry as Record<string, unknown>
    const productId = stringField(line, "productId", 160, "Product id")
    if (!productId) throw new ValidationError("Invalid cart line.")
    const quantity = Math.floor(Number(line.quantity))
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QTY) {
      throw new ValidationError(`Quantity must be between 1 and ${MAX_QTY}.`)
    }
    const skuPrice = line.skuPrice == null ? undefined : Number(line.skuPrice)
    return {
      productId,
      name: stringField(line, "name", 200, "Item name"),
      image: stringField(line, "image", 500, "Item image"),
      category: stringField(line, "category", 120, "Item category"),
      price: 0,
      quantity,
      skuPrice: Number.isFinite(skuPrice) ? skuPrice : undefined,
    }
  })

  const s = raw.shipping
  if (!s || typeof s !== "object" || Array.isArray(s)) {
    throw new ValidationError("Incomplete shipping details.")
  }
  const ship = s as Record<string, unknown>
  // Still accepted (and validated) so older clients keep working, but it no longer affects the
  // price: delivery is quoted and paid separately after the order.
  const method = ship.shippingMethod ?? "standard"
  if (method !== "standard" && method !== "express") {
    throw new ValidationError("Choose a valid shipping method.")
  }
  const shipping: Shipping = {
    firstName: stringField(ship, "firstName", 80, "First name"),
    lastName: stringField(ship, "lastName", 80, "Last name"),
    email: stringField(ship, "email", 254, "Email").toLowerCase(),
    phone: stringField(ship, "phone", 40, "Phone"),
    address: stringField(ship, "address", 200, "Address"),
    apartment: stringField(ship, "apartment", 120, "Apartment"),
    city: stringField(ship, "city", 80, "City"),
    state: stringField(ship, "state", 80, "State"),
    zip: stringField(ship, "zip", 20, "Postal code"),
    country: stringField(ship, "country", 60, "Country") || "Nigeria",
    lga: stringField(ship, "lga", 80, "Local government area"),
    area: stringField(ship, "area", 80, "Area"),
    shippingMethod: method,
  }
  if (!shipping.email || !shipping.address || !shipping.city) {
    throw new ValidationError("Incomplete shipping details.")
  }
  if (!EMAIL_RE.test(shipping.email)) throw new ValidationError("Enter a valid email address.")

  const pm = raw.paymentMethod ?? "card"
  if (typeof pm !== "string" || !(CHECKOUT_PAYMENT_METHODS as readonly string[]).includes(pm)) {
    throw new ValidationError("Choose a valid payment method.")
  }

  const rawCodes = [
    ...(Array.isArray(raw.promoCodes) ? raw.promoCodes : []),
    // Legacy single-code field
    raw.promoCode ?? "",
  ]
  if (rawCodes.length > 10) throw new ValidationError(PROMO_STACKING_ERROR)
  const promoCodes = Array.from(
    new Set(
      rawCodes
        .map(c => (typeof c === "string" ? c : "").trim().toUpperCase())
        .filter(c => c.length > 0 && c.length <= 40),
    ),
  )
  const rewardCount = promoCodes.filter(isRewardCode).length
  const regularCount = promoCodes.length - rewardCount
  if (promoCodes.length > MAX_PROMO_CODES || rewardCount > 1 || regularCount > 1) {
    throw new ValidationError(PROMO_STACKING_ERROR)
  }

  const deliveryOptionId =
    typeof raw.deliveryOptionId === "string" && raw.deliveryOptionId.trim()
      ? raw.deliveryOptionId.trim().slice(0, 40)
      : null

  return { items, shipping, paymentMethod: pm as PaymentMethod, promoCodes, deliveryOptionId }
}

/**
 * Removes an order that was saved but could not be sent to payment, only while it is unpaid.
 * Returns whether the row is gone.
 */
async function discardUnpaidOrder(db: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await db
    .from("orders")
    .delete()
    .eq("id", id)
    .eq("payment_status", "unpaid")
    .select("id")
  if (error) console.error("[orders] could not remove unpaid order:", id, error.message)
  return Boolean(data?.length)
}

/**
 * An order that carries a private code and could not be sent to payment goes away, and only
 * then is the code given back: a discounted order never stays behind without its code. If the
 * order cannot be removed, the code stays tied to it.
 */
async function undoPrivateOrder(db: SupabaseClient, id: string, code: string, reference: string) {
  if (await discardUnpaidOrder(db, id)) await releaseClaim(db, code, reference)
}

/** Gives a private code back, only if this order's reference is the one that holds it. */
async function releaseClaim(db: SupabaseClient, code: string, reference: string) {
  const { error } = await db
    .from("promo_codes")
    .update({ claimed_order_reference: null, claimed_at: null })
    .eq("code", code)
    .eq("claimed_order_reference", reference)
  if (error) console.error("[orders] could not release code claim:", code, error.message)
}

function isLocalDevHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
}

/** Where Paystack should send the customer after payment. */
function resolveCheckoutOrigin(request: Request): string {
  const site = getSiteUrl().replace(/\/$/, "")
  const candidates: string[] = []

  const origin = request.headers.get("origin")
  if (origin && /^https?:\/\//i.test(origin)) {
    candidates.push(origin.replace(/\/$/, ""))
  }
  const referer = request.headers.get("referer")
  if (referer) {
    try {
      candidates.push(new URL(referer).origin)
    } catch {
      /* ignore */
    }
  }
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  const proto = request.headers.get("x-forwarded-proto") ?? "http"
  if (host) candidates.push(`${proto}://${host}`.replace(/\/$/, ""))

  const allowed = new Set<string>([site])
  try {
    const siteHost = new URL(site).hostname
    if (isLocalDevHost(siteHost) || process.env.NODE_ENV !== "production") {
      allowed.add("http://localhost:3000")
      allowed.add("http://127.0.0.1:3000")
    }
  } catch {
    /* ignore */
  }

  for (const c of candidates) {
    try {
      const u = new URL(c)
      if (allowed.has(u.origin)) return u.origin
      // Same host as configured site (http/https drift)
      if (u.hostname === new URL(site).hostname) return u.origin
    } catch {
      /* ignore */
    }
  }

  return site
}

export async function POST(request: Request) {
  // Holding page until launch: no orders or form posts from stale tabs (lib/holding.ts).
  if (SITE_HOLDING) return holdingResponse()
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`orders-create:${ip}`, 10, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const body = parseBody(await readJsonObject(request, 64_000))
    const items = body.items
    const shipping = body.shipping

    const admin = createAdminClient()
    // Order insert policy is service-role only (migration 027)
    if (!admin) {
      console.error("[orders] SUPABASE_SERVICE_ROLE_KEY is not configured")
      return jsonError("Checkout is temporarily unavailable.", 503)
    }
    const supabase = admin

    // A private code (one regular code that belongs to an email) unlocks collection and direct
    // payment. Its state is decided by the database when it is claimed, below.
    const regularCode = body.promoCodes.find(c => !isRewardCode(c))
    const { data: privateRow, error: privateError } = regularCode
      ? await supabase
          .from("promo_codes")
          .select("*")
          .eq("code", regularCode)
          .not("assigned_email", "is", null)
          .maybeSingle()
      : { data: null, error: null }
    if (privateError) {
      // A private code is applied only through the claim, so a failed lookup must not fall through.
      console.error("[orders] private code lookup:", privateError.message)
      return jsonError("Could not create order. Please try again.", 500)
    }
    const earlyUse = checkPrivateCodeUse({
      privateCode: privateRow ? { allowCollect: Boolean(privateRow.allow_collect) } : null,
      deliveryOptionId: body.deliveryOptionId,
      paymentMethod: body.paymentMethod,
    })
    if (earlyUse.error) throw new ValidationError(earlyUse.error)
    const wantsCollect = earlyUse.collect

    const { productsById, dealsById } = await loadPricingRows(supabase, items)
    const { lines: pricedLines, originalTotal, problems } = priceOrderLines(
      items,
      productsById,
      dealsById,
    )

    if (problems.length) {
      return NextResponse.json(
        { error: problems.join(". ") + ".", stockIssues: problems },
        { status: 409 },
      )
    }
    if (!pricedLines.length) {
      return jsonError("Cart is empty.", 400)
    }

    const subtotal = pricedLines.reduce((s, i) => s + i.price * i.quantity, 0)
    const unitCount = pricedLines.reduce((s, i) => s + i.quantity, 0)

    // Delivery fee, computed AUTHORITATIVELY server-side (client fee is never trusted).
    // Rules: lib/delivery/rules.ts. Settings: Admin -> Delivery (lib/delivery/settings.ts).
    const settings = await getDeliverySettings()
    const now = new Date()
    const zone = resolveZone(
      { country: shipping.country, state: shipping.state, lga: shipping.lga },
      settings,
    )
    const free = isFreeDelivery(zone, originalTotal, settings, now)
    const optionId = body.deliveryOptionId ?? ""
    const DELIVERY_CHANGED =
      "Delivery options have changed. Please choose your delivery option again."

    // "Arranged after order" (owner decision, Dec 2026): the rest of Oyo State, outside
    // Nigeria, and anywhere GIG can't price. No fee now; the owner contacts the customer.
    // `free`: the sale would make it free, so she shouldn't charge for it.
    type ManualReason = "oyo_outside_ibadan" | "outside_nigeria" | "gig_unavailable"
    const manualDelivery = (reason: ManualReason, extra: Record<string, unknown> = {}) => ({
      provider: "manual",
      zone: "manual",
      needsQuote: true,
      reason,
      free: manualQualifiesForFree(shipping.country, originalTotal, settings, now),
      ...extra,
    })

    let shippingMethod = "manual"
    let shippingCost = 0
    let delivery: Record<string, unknown> = manualDelivery(
      isNigeria(shipping.country) ? "oyo_outside_ibadan" : "outside_nigeria",
    )

    if (wantsCollect) {
      shippingMethod = COLLECT_OPTION_ID
      shippingCost = earlyUse.deliveryFeeNgn ?? 0
      delivery = { ...COLLECT_DELIVERY }
    } else if (zone === "ibadan") {
      const lga = findIbadanLga(settings, shipping.lga)
      const option = ibadanOptions(originalTotal, settings, now).find(o => o.id === optionId)
      if (!option) throw new ValidationError(DELIVERY_CHANGED)
      shippingCost = option.feeNgn
      shippingMethod = option.id
      delivery = {
        provider: "rider",
        zone,
        option: option.id,
        label: option.label,
        eta: option.eta,
        feeNgn: shippingCost,
        free,
        lga: lga?.lga ?? shipping.lga,
        area: shipping.area || OTHER_AREA,
        areaListed: Boolean(lga?.areas.some(a => a.toLowerCase() === shipping.area.toLowerCase())),
      }
    } else if (zone === "gig") {
      const cart = { units: unitCount, subtotalNgn: subtotal }
      const ownerFallback = gigFallbackFee(settings, shipping.state)
      // Checkout had no GIG price for this address (GIG down or not serving the state).
      const gigUnavailable = (requestedOptionId?: string) =>
        manualDelivery("gig_unavailable", requestedOptionId ? { requestedOptionId } : {})

      try {
        if (!optionId) {
          delivery = gigUnavailable()
        } else if (optionId === GIG_FALLBACK_OPTION) {
          // The owner's own fallback price; she confirms the terminal with the customer.
          if (ownerFallback == null) {
            delivery = gigUnavailable(optionId)
          } else {
            shippingCost = free ? 0 : ownerFallback
            shippingMethod = GIG_FALLBACK_OPTION
            delivery = { provider: "gig", zone, optionId, fallback: true, feeNgn: shippingCost, free }
          }
        } else if (optionId === GIG_HOME_OPTION) {
          // Home delivery: re-priced from the address (never from client data).
          if (!isGigConfigured()) throw new GigApiError("GIG is not configured", 503)
          const stateId = await gigStateIdByName(shipping.state)
          const location = approxNigeriaLocation(shipping.state, shipping.city)
          const quote = stateId != null && location ? await priceGigHomeDelivery(stateId, location, cart) : null
          if (!quote) throw new GigApiError("GIG home delivery is unavailable for this address", 404)
          shippingCost = free ? 0 : quote.priceNgn
          shippingMethod = GIG_HOME_OPTION
          delivery = {
            provider: "gig",
            zone,
            optionId,
            mode: "home",
            free,
            feeNgn: shippingCost,
            ...(free ? { gigRateNgn: quote.priceNgn } : {}),
            stationId: quote.stationId,
            stationName: quote.stationName,
          }
        } else {
          const parsed = parseGigOptionId(optionId)
          if (!parsed) throw new ValidationError(DELIVERY_CHANGED)
          if (!isGigConfigured()) throw new GigApiError("GIG is not configured", 503)
          const quote = await priceGigTerminalOption(parsed.stationId, parsed.serviceCentreId, cart)
          shippingCost = free ? 0 : quote.priceNgn
          shippingMethod = optionId
          delivery = {
            provider: "gig",
            zone,
            optionId,
            stationId: parsed.stationId,
            serviceCentreId: parsed.serviceCentreId,
            free,
            feeNgn: shippingCost,
            ...(free ? { gigRateNgn: quote.priceNgn } : {}),
            stationName: quote.stationName,
            serviceCentreName: quote.serviceCentreName,
            address: quote.address,
          }
        }
      } catch (err) {
        if (err instanceof ValidationError) throw err
        // GIG failed between the quote and the order: arrange it after the order instead.
        const msg = err instanceof Error ? err.message : String(err)
        console.error("[orders] GIG pricing:", msg)
        shippingCost = 0
        shippingMethod = "manual"
        delivery = gigUnavailable(optionId)
      }
    }

    // No VAT (client, Dec 2026). The column stays for older orders.
    const tax = 0

    let discount = 0
    const appliedCodes: string[] = []

    // Attach customer session only — never the admin cookie jar.
    // Also require shipping email to match the signed-in customer email for user_id.
    const browserish = await createClient("customer")
    let userId: string | null = null
    let authUserId: string | null = null
    if (browserish) {
      const { data: { user } } = await browserish.auth.getUser()
      if (user?.id) {
        authUserId = user.id
        if (user.email && user.email.toLowerCase() === shipping.email) {
          userId = user.id
        }
      }
    }

    const discountOf = (promo: { discount_ngn: unknown; discount_pct: unknown }) => {
      if (promo.discount_ngn != null && Number(promo.discount_ngn) > 0) return Number(promo.discount_ngn)
      if (promo.discount_pct != null) return Math.round(subtotal * (Number(promo.discount_pct) / 100))
      return 0
    }

    // parseBody already enforced: at most one regular code + one RWD- code.
    for (const code of body.promoCodes) {
      if (privateRow && code === privateRow.code) {
        // Applied only if the claim below succeeds; otherwise the order is refused.
        appliedCodes.push(privateRow.code)
        discount += discountOf(privateRow)
        continue
      }
      const { data: promo, error: promoError } = await supabase
        .from("promo_codes")
        .select("*")
        .eq("code", code)
        .eq("is_active", true)
        .is("assigned_email", null)
        .maybeSingle()

      // A failed read must not drop a discount the customer was shown.
      if (promoError) {
        console.error("[orders] promo lookup:", promoError.message)
        return jsonError(CODE_CHECK_FAILED, 503)
      }
      if (!promo) continue

      const expired = promo.expires_at && new Date(promo.expires_at) < new Date()
      const exhausted = promo.max_uses != null && promo.used_count >= promo.max_uses
      let allowed = !expired && !exhausted

      if (allowed && isRewardCode(code)) {
        if (!authUserId) {
          allowed = false
        } else {
          const { data: redemption, error: redemptionError } = await supabase
            .from("reward_redemptions")
            .select("id")
            .eq("promo_code", code)
            .eq("user_id", authUserId)
            .maybeSingle()
          if (redemptionError) {
            console.error("[orders] reward lookup:", redemptionError.message)
            return jsonError(CODE_CHECK_FAILED, 503)
          }
          allowed = Boolean(redemption)
        }
      }

      if (!allowed) continue

      appliedCodes.push(promo.code)
      discount += discountOf(promo)
    }

    discount = Math.min(subtotal, discount)

    const total = Math.max(0, subtotal - discount + shippingCost + tax)
    const reference = generateOrderReference()

    // Paystack cannot take a zero total; a private code that covers everything is paid directly.
    const useAtTotal = checkPrivateCodeUse({
      privateCode: privateRow ? { allowCollect: Boolean(privateRow.allow_collect) } : null,
      deliveryOptionId: body.deliveryOptionId,
      paymentMethod: body.paymentMethod,
      totalNgn: total,
    })
    if (useAtTotal.error) throw new ValidationError(useAtTotal.error)

    // One private code, one order: the database locks the code and decides from the current row.
    if (privateRow) {
      const { data: status, error: claimError } = await supabase.rpc("claim_private_code", {
        p_code: privateRow.code,
        p_email: normalizeEmail(shipping.email),
        p_reference: reference,
      })
      if (claimError) {
        console.error("[orders] claim_private_code:", claimError.message)
        return jsonError("Could not create order. Please try again.", 500)
      }
      const words = privateCodeWords(String(status))
      if (words) throw new ValidationError(words)
    }

    const orderRow = {
      reference,
      user_id: userId,
      guest_email: shipping.email,
      items: pricedLines,
      shipping_address: {
        firstName: shipping.firstName,
        lastName: shipping.lastName,
        email: shipping.email,
        phone: shipping.phone,
        address: shipping.address,
        apartment: shipping.apartment,
        city: shipping.city,
        state: shipping.state,
        zip: shipping.zip,
        country: shipping.country,
        // Delivery selection snapshot (no DB migration needed; waybill added post-payment in a later pass).
        delivery,
      },
      shipping_method: shippingMethod,
      shipping_cost: shippingCost,
      subtotal,
      tax,
      discount,
      promo_code: appliedCodes[0] ?? null,
      applied_promo_codes: appliedCodes,
      total,
      status: "pending",
      payment_status: "unpaid",
      payment_method: body.paymentMethod,
    }

    const { data: inserted, error: insertError } = await supabase
      .from("orders")
      .insert(orderRow)
      .select("id, reference")
      .single()

    if (insertError || !inserted) {
      console.error("[orders] insert:", insertError?.message)
      if (privateRow) await releaseClaim(supabase, privateRow.code, reference)
      return jsonError("Could not create order. Please try again.", 500)
    }

    // Allowlist checkout return host (env site URL + local only in non-prod).
    const siteUrl = resolveCheckoutOrigin(request)
    const callbackUrl = `${siteUrl}/checkout/callback`

    // Paying HAYDA SKINCo. directly: no Paystack. The owner records the payment with Mark as paid.
    if (body.paymentMethod === DIRECT_PAYMENT_METHOD) {
      after(() =>
        sendDirectOrderSavedEmail({
          to: shipping.email,
          name: `${shipping.firstName} ${shipping.lastName}`.trim(),
          reference,
          items: pricedLines.map(l => ({ name: l.name, quantity: l.quantity, price: l.price, image: l.image })),
          total,
          delivery: delivery as DeliveryInfo,
        }),
      )
      return NextResponse.json({ direct: true, orderId: inserted.id, reference, total })
    }

    // Mock / offline path — only when Paystack secret is unset (never if keys are set)
    if (allowMockCheckout()) {
      return NextResponse.json({
        mock: true,
        orderId: inserted.id,
        reference,
        authorization_url: `${siteUrl}/checkout/callback?reference=${encodeURIComponent(reference)}&mock=1`,
        total,
      })
    }

    if (!isPaystackConfigured()) {
      if (privateRow) await undoPrivateOrder(supabase, inserted.id, privateRow.code, reference)
      return jsonError("Payments are not configured.", 503)
    }

    let paystack: Awaited<ReturnType<typeof initializeTransaction>>
    try {
      paystack = await initializeTransaction({
        email: shipping.email,
        amountNgn: total,
        reference,
        callbackUrl,
        metadata: {
          order_id: inserted.id,
          reference,
          custom_fields: [
            { display_name: "Order", variable_name: "order_ref", value: reference },
          ],
        },
      })
    } catch (err) {
      if (privateRow) await undoPrivateOrder(supabase, inserted.id, privateRow.code, reference)
      throw err
    }

    await supabase
      .from("orders")
      .update({ paystack_access_code: paystack.access_code })
      .eq("id", inserted.id)

    return NextResponse.json({
      mock: false,
      orderId: inserted.id,
      reference: paystack.reference,
      authorization_url: paystack.authorization_url,
      access_code: paystack.access_code,
      total,
    })
  } catch (err) {
    return errorResponse("orders", err, "Checkout failed. Please try again.")
  }
}
