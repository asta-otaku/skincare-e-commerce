import { after, NextResponse } from "next/server"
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
import { generateOrderReference } from "@/lib/paystack"
import {
  findCustomerIdByEmail,
  removePaidItemsFromCart,
  settlePaid,
  writeSettledAt,
} from "@/lib/offline-order-server"
import { sendOrderConfirmationIfNew } from "@/lib/email/order"
import { revalidateStockForOrder } from "@/lib/stock-revalidate"
import { isDealCartId } from "@/lib/deals"
import {
  loadPricingRows,
  priceOrderLines,
  type PricedLine,
  type PricingItem,
} from "@/lib/order-pricing"
import {
  OFFLINE_DELIVERY_METHODS,
  OFFLINE_DELIVERY_PROVIDER,
  OFFLINE_ORDER_MESSAGES,
  OFFLINE_PAYMENT_METHODS,
  checkAmountReceived,
  type OfflineDeliveryMethod,
  type OfflinePaymentMethod,
} from "@/lib/offline-order"

type Db = NonNullable<ReturnType<typeof createAdminClient>>

const MAX_LINES = 50
const MAX_QTY = 999
const MAX_NGN = 100_000_000

type Body = {
  items: (PricingItem & { variantLabel: string })[]
  customer: {
    firstName: string
    lastName: string
    email: string
    phone: string
    address: string
    city: string
    state: string
  }
  delivery: { method: OfflineDeliveryMethod; feeNgn: number }
  discountNgn: number
  payment: { method: OfflinePaymentMethod; amountNgn: number; reference: string; note: string }
  sendEmail: boolean
  idempotencyKey: string
  preview: boolean
}

function objectField(raw: Record<string, unknown>, key: string, label: string) {
  const value = raw[key]
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`${label} is missing.`)
  }
  return value as Record<string, unknown>
}

function amountField(value: unknown, label: string): number {
  if (value == null || value === "") return 0
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0 || n > MAX_NGN) {
    throw new ValidationError(`${label} must be a whole number of naira.`)
  }
  return n
}

function parseBody(raw: Record<string, unknown>): Body {
  const preview = raw.preview === true

  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    throw new ValidationError(OFFLINE_ORDER_MESSAGES.noProducts)
  }
  if (raw.items.length > MAX_LINES) {
    throw new ValidationError(`A single order can hold at most ${MAX_LINES} different items.`)
  }
  const items = raw.items.map(entry => {
    if (!entry || typeof entry !== "object") throw new ValidationError("Invalid cart line.")
    const line = entry as Record<string, unknown>
    const productId = stringField(line, "productId", 160, "Product id")
    // Deals are not sold through this form.
    if (!productId || isDealCartId(productId)) throw new ValidationError("Invalid cart line.")
    const quantity = Math.floor(Number(line.quantity))
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QTY) {
      throw new ValidationError(`Quantity must be between 1 and ${MAX_QTY}.`)
    }
    return {
      productId,
      name: "",
      category: "",
      quantity,
      variantLabel: stringField(line, "variantLabel", 120, "Size"),
    }
  })

  const delivery = objectField(raw, "delivery", "Delivery")
  const deliveryMethod = OFFLINE_DELIVERY_METHODS.find(m => m.value === delivery.method)
  if (!deliveryMethod) throw new ValidationError("Choose a valid delivery method.")
  const parsedDelivery = {
    method: deliveryMethod.value,
    feeNgn: amountField(delivery.feeNgn, "Delivery fee"),
  }
  const discountNgn = amountField(raw.discountNgn, "Agreed discount")

  const base = {
    items,
    delivery: parsedDelivery,
    discountNgn,
    sendEmail: raw.sendEmail === true,
    preview,
  }
  if (preview) {
    // Totals only: no customer, payment or key needed.
    return {
      ...base,
      customer: { firstName: "", lastName: "", email: "", phone: "", address: "", city: "", state: "" },
      payment: { method: "bank_transfer", amountNgn: 0, reference: "", note: "" },
      idempotencyKey: "",
    }
  }

  const c = objectField(raw, "customer", "Customer details")
  const customer = {
    firstName: stringField(c, "firstName", 80, "First name"),
    lastName: stringField(c, "lastName", 80, "Last name"),
    email: stringField(c, "email", 254, "Email").toLowerCase(),
    phone: stringField(c, "phone", 40, "Phone"),
    address: stringField(c, "address", 200, "Address"),
    city: stringField(c, "city", 80, "City"),
    state: stringField(c, "state", 80, "State"),
  }
  if (!customer.firstName || !customer.lastName || !customer.email || !customer.phone) {
    throw new ValidationError("Incomplete customer details.")
  }
  if (!EMAIL_RE.test(customer.email)) throw new ValidationError("Enter a valid email address.")

  const p = objectField(raw, "payment", "Payment details")
  const method = OFFLINE_PAYMENT_METHODS.find(m => m === p.method)
  if (!method) throw new ValidationError(OFFLINE_ORDER_MESSAGES.noMethod)
  const payment = {
    method,
    amountNgn: amountField(p.amountNgn, "Amount received"),
    reference: stringField(p, "reference", 120, "Payment reference"),
    note: stringField(p, "note", 500, "Note"),
  }

  const idempotencyKey = typeof raw.idempotencyKey === "string" ? raw.idempotencyKey.trim() : ""
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(idempotencyKey)) {
    throw new ValidationError("Missing request id.")
  }

  return { ...base, customer, payment, idempotencyKey }
}

export async function POST(request: Request) {
  try {
    const guard = await requireStoreRole(request, { fullAdminOnly: true })
    if (guard instanceof Response) return guard

    const body = parseBody(await readJsonObject(request, 64_000))

    const db = createAdminClient()
    if (!db) {
      console.error("[admin-orders-create] SUPABASE_SERVICE_ROLE_KEY is not configured")
      return jsonError("Service unavailable.", 503)
    }

    // A repeat of a request that already saved: hand back that order, change nothing.
    if (!body.preview) {
      const stop = await clearLeftover(db, body.idempotencyKey)
      if (stop) return stop
    }

    const priced = await priceItems(db, body.items)
    if ("response" in priced) return priced.response
    const { lines } = priced

    const subtotal = lines.reduce((s, l) => s + l.price * l.quantity, 0)
    const discount = Math.min(subtotal, body.discountNgn)
    const total = Math.max(0, subtotal - discount + body.delivery.feeNgn)

    if (body.preview) {
      return NextResponse.json({
        lines,
        subtotal,
        deliveryFee: body.delivery.feeNgn,
        discount,
        total,
      })
    }

    const mismatch = checkAmountReceived(total, body.payment.amountNgn)
    if (mismatch) return jsonError(mismatch, 400)

    // The email decides the link to an account (and so points); a guest order has none.
    const userId = await findCustomerIdByEmail(db, body.customer.email)

    const { customer } = body
    const reference = generateOrderReference()
    const record = {
      method: body.payment.method,
      amountNgn: body.payment.amountNgn,
      reference: body.payment.reference,
      receivedAt: new Date().toISOString(),
    }
    const insertOrder = () =>
      db
        .from("orders")
        .insert({
          reference,
          user_id: userId,
          guest_email: customer.email,
          items: lines,
          shipping_address: {
            firstName: customer.firstName,
            lastName: customer.lastName,
            email: customer.email,
            phone: customer.phone,
            address: customer.address,
            apartment: "",
            city: customer.city,
            state: customer.state,
            zip: "",
            country: "Nigeria",
            delivery: {
              provider: OFFLINE_DELIVERY_PROVIDER,
              method: body.delivery.method,
              feeNgn: body.delivery.feeNgn,
              needsQuote: false,
            },
          },
          shipping_method: body.delivery.method,
          shipping_cost: body.delivery.feeNgn,
          subtotal,
          tax: 0,
          discount,
          total,
          status: "pending",
          payment_status: "unpaid",
          payment_method: body.payment.method,
          source: "admin",
          created_by: guard.userId,
          offline_payment: record,
          idempotency_key: body.idempotencyKey,
        })
        .select("id, reference")
        .single()

    let { data: inserted, error: insertError } = await insertOrder()
    if (insertError?.code === "23505") {
      // Same key as an earlier try: a paid one is the answer, an unpaid one is replaced by this save.
      const stop = await clearLeftover(db, body.idempotencyKey)
      if (stop) return stop
      ;({ data: inserted, error: insertError } = await insertOrder())
    }
    if (insertError || !inserted) {
      console.error("[admin-orders-create] insert:", insertError?.message)
      return jsonError(OFFLINE_ORDER_MESSAGES.saveFailed, 500)
    }

    // The note stays out of the order row: customers can read their own order rows.
    if (body.payment.note) {
      const { error: noteError } = await db
        .from("order_admin_notes")
        .insert({ order_id: inserted.id, note: body.payment.note, created_by: guard.userId })
      if (noteError) {
        console.error("[admin-orders-create] note:", noteError.message)
        const { error: undoError } = await db
          .from("orders")
          .delete()
          .eq("id", inserted.id)
          .eq("payment_status", "unpaid")
        if (undoError) console.error("[admin-orders-create] could not remove unpaid row:", reference, undoError.message)
        return jsonError(OFFLINE_ORDER_MESSAGES.saveFailed, 500)
      }
    }

    return await settle(db, body, { id: String(inserted.id), reference, total, paid: false }, userId, record)
  } catch (err) {
    return errorResponse("admin-orders-create", err, OFFLINE_ORDER_MESSAGES.saveFailed)
  }
}

async function findByKey(db: Db, key: string) {
  const { data } = await db
    .from("orders")
    .select("id, reference, total, payment_status")
    .eq("idempotency_key", key)
    .maybeSingle()
  if (!data) return null
  return {
    id: String(data.id),
    reference: String(data.reference),
    total: Number(data.total),
    paid: data.payment_status === "paid",
  }
}

type SavedOrder = NonNullable<Awaited<ReturnType<typeof findByKey>>>

/**
 * A row already holds this key. Paid: answer with it. Unpaid (a failed earlier try): remove it so
 * this request saves fresh from its own items. Returns null when the key is free to use.
 */
async function clearLeftover(db: Db, key: string): Promise<Response | null> {
  const saved = await findByKey(db, key)
  if (!saved) return null
  const answer = () => NextResponse.json({ reference: saved.reference, total: saved.total, alreadySaved: true })
  if (saved.paid) return answer()
  const { data: removed, error } = await db
    .from("orders")
    .delete()
    .eq("id", saved.id)
    .eq("payment_status", "unpaid")
    .select("id")
  if (error) console.error("[admin-orders-create] could not remove unpaid row:", saved.reference, error.message)
  if (removed?.length) return null
  const now = await findByKey(db, key)
  if (!now) return null
  if (now.paid) return answer()
  return jsonError(OFFLINE_ORDER_MESSAGES.saveFailed, 500)
}

/** One transaction: stock, paid, processing, points. Removes the row only if it is still unpaid. */
async function settle(
  db: Db,
  body: Body,
  order: SavedOrder,
  userId: string | null,
  record: Record<string, unknown>,
): Promise<Response> {
  const { id, reference, total } = order
  const result = await settlePaid(db, reference)
  let paid = result.ok

  if (!result.ok) {
    console.error("[admin-orders-create] fulfil:", result.message)
    // The reply can be lost after the database committed, so never delete a paid row.
    const { data: removed, error: deleteError } = await db
      .from("orders")
      .delete()
      .eq("id", id)
      .eq("payment_status", "unpaid")
      .select("id")
    if (deleteError) {
      console.error("[admin-orders-create] could not remove unpaid row:", reference, deleteError.message)
    }
    if (!removed?.length) {
      const { data: current } = await db.from("orders").select("payment_status").eq("id", id).maybeSingle()
      paid = current?.payment_status === "paid"
    }
    if (!paid) {
      if (/insufficient stock/i.test(result.message ?? "")) {
        // Someone else bought it first: say which product, in checkout's words.
        const again = await priceItems(db, body.items)
        if ("response" in again) return again.response
        return jsonError(OFFLINE_ORDER_MESSAGES.saveFailed, 409)
      }
      return jsonError(OFFLINE_ORDER_MESSAGES.saveFailed, 500)
    }
  }

  const message = result.ok ? result.message : undefined
  if (!(await writeSettledAt(db, id, record, "receivedAt"))) {
    console.error("[admin-orders-create] settledAt not written:", reference)
  }
  if (userId) {
    await removePaidItemsFromCart(db, userId, body.items)
  }
  if (body.sendEmail) after(() => sendOrderConfirmationIfNew(reference, message))
  after(() => revalidateStockForOrder(db, reference))

  return NextResponse.json({ reference, total, alreadySaved: false })
}

/** Price the lines from the database, as checkout does. A size is picked by its label. */
async function priceItems(
  db: Db,
  items: Body["items"],
): Promise<{ lines: PricedLine[] } | { response: Response }> {
  const { productsById, dealsById } = await loadPricingRows(db, items)

  const sizeLabels: string[] = []
  const withPrices: PricingItem[] = items.map(item => {
    const variants = productsById.get(item.productId)?.variants
    const list = Array.isArray(variants) ? (variants as { label?: unknown; price?: unknown }[]) : []
    if (!list.length) {
      sizeLabels.push("")
      return item
    }
    // Same default as the shop: the first size.
    const chosen = item.variantLabel ? list.find(v => v.label === item.variantLabel) : list[0]
    if (!chosen) throw new ValidationError("Unknown size for this product.")
    sizeLabels.push(String(chosen.label ?? ""))
    return { ...item, skuPrice: Number(chosen.price) }
  })

  const { lines, problems } = priceOrderLines(withPrices, productsById, dealsById)
  if (problems.length) {
    return {
      response: NextResponse.json(
        { error: problems.join(". ") + ".", stockIssues: problems },
        { status: 409 },
      ),
    }
  }
  // Orders store a line's name only, so the size goes into it for whoever packs the order.
  return {
    lines: lines.map((l, i) => (sizeLabels[i] ? { ...l, name: `${l.name} (${sizeLabels[i]})` } : l)),
  }
}
