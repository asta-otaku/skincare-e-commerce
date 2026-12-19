/**
 * The one place an order's lines are priced from database rows (client prices are never used).
 * Shared by checkout (/api/orders) and the owner's "New order" (/api/admin/orders/create).
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import {
  calculateUnitPrice,
  getProductMoq,
  normalizePriceTiers,
} from "@/lib/products"
import { bareDealId, dealSalePrice, isDealCartId } from "@/lib/deals"
import { allowedSkuPrices, dealOriginalUnit, productOriginalUnit } from "@/lib/delivery/original-total"
import { isMissingArchiveColumn, markArchiveColumnMissing } from "@/lib/supabase/archive-column"

type Row = Record<string, unknown>

export type PricingItem = {
  productId: string
  name: string
  category: string
  quantity: number
  /** Selected variant list price; checked against the product's variants. */
  skuPrice?: number
}

export type PricedLine = {
  productId: string
  name: string
  image: string
  category: string
  price: number
  quantity: number
}

export type PricedOrderLines = {
  lines: PricedLine[]
  /** Regular (pre-sale, pre-discount) items total: decides free delivery during a sale. */
  originalTotal: number
  /** Refusals, in the words shown to the person ordering. Empty when the order can go ahead. */
  problems: string[]
}

export const unavailableMessage = (name: string) => `${name} is unavailable`

export const stockShortMessage = (name: string, available: number, need: number) =>
  `${name} only has ${available} left (you need ${need})`

/** Read the deals, and the products (plus any deal components) the items refer to. */
export async function loadPricingRows(
  db: SupabaseClient,
  items: { productId: string }[],
): Promise<{ productsById: Map<string, Row>; dealsById: Map<string, Row> }> {
  const productIds = [
    ...new Set(
      items
        .map(i => i.productId)
        .filter((id): id is string => Boolean(id) && !isDealCartId(String(id))),
    ),
  ]
  const dealIds = [
    ...new Set(
      items
        .map(i => i.productId)
        .filter((id): id is string => Boolean(id) && isDealCartId(String(id)))
        .map(id => bareDealId(String(id))),
    ),
  ]

  const dealsRes = dealIds.length
    ? await db
        .from("deals")
        .select("id, title, image_url, original_price, discount_pct, price, items, is_active, brand_name")
        .in("id", dealIds)
    : { data: [] as Row[] }

  const dealsById = new Map((dealsRes.data ?? []).map(r => [String(r.id), r as Row]))

  const componentIds: string[] = []
  for (const deal of dealsById.values()) {
    if (!Array.isArray(deal.items)) continue
    for (const di of deal.items as { productId?: string }[]) {
      if (di.productId) componentIds.push(String(di.productId))
    }
  }

  const allProductIds = [...new Set([...productIds, ...componentIds])]
  const productColumns =
    "id, name, price, discount_pct, price_tiers, moq, stock, is_published, image_url, category, categories, variants"
  let productsRes = allProductIds.length
    ? await db
        .from("products")
        .select(`${productColumns}, is_archived`)
        .in("id", allProductIds)
    : { data: [] as Row[], error: null }
  if (productsRes.error && isMissingArchiveColumn(productsRes.error.message)) {
    markArchiveColumnMissing()
    productsRes = await db.from("products").select(productColumns).in("id", allProductIds)
  }

  const productsById = new Map((productsRes.data ?? []).map(r => [String(r.id), r as Row]))
  return { productsById, dealsById }
}

export function priceOrderLines(
  items: PricingItem[],
  productsById: Map<string, Row>,
  dealsById: Map<string, Row>,
): PricedOrderLines {
  const problems: string[] = []
  const lines: PricedLine[] = []
  let originalTotal = 0
  const stockDemand = new Map<string, { need: number; name: string }>()

  function addDemand(pid: string, need: number, name: string) {
    const cur = stockDemand.get(pid)
    if (cur) cur.need += need
    else stockDemand.set(pid, { need, name })
  }

  for (const item of items) {
    const qty = item.quantity

    if (isDealCartId(item.productId)) {
      const deal = dealsById.get(bareDealId(item.productId))
      if (!deal || deal.is_active === false) {
        problems.push(`${item.name || "Deal"} is no longer available`)
        continue
      }
      const dealItems = Array.isArray(deal.items)
        ? (deal.items as { productId?: string; name?: string; qty?: number; price?: number }[])
        : []
      if (!dealItems.length) {
        problems.push(`${String(deal.title || "Deal")} has no products`)
        continue
      }
      for (const di of dealItems) {
        const cid = di.productId ? String(di.productId) : ""
        if (!cid) continue
        const cqty = Math.max(1, Math.floor(Number(di.qty) || 1)) * qty
        const prow = productsById.get(cid)
        if (!prow || prow.is_published === false || prow.is_archived === true) {
          problems.push(
            unavailableMessage(`${di.name || cid} in ${String(deal.title || "deal")}`),
          )
          continue
        }
        addDemand(cid, cqty, String(prow.name || di.name || cid))
      }
      const originalPrice = dealOriginalUnit(deal)
      originalTotal += originalPrice * qty
      const discountPct = Math.min(100, Math.max(0, Number(deal.discount_pct ?? 0)))
      const salePrice = dealSalePrice({
        originalPrice,
        discountPct,
        salePrice: Number(deal.price) || originalPrice,
      })
      lines.push({
        productId: item.productId,
        name: String(deal.title || item.name),
        image: String(deal.image_url || "/placeholder.svg"),
        category: "Deal",
        price: salePrice,
        quantity: qty,
      })
      continue
    }

    const row = productsById.get(item.productId)
    if (!row || row.is_published === false || row.is_archived === true) {
      problems.push(unavailableMessage(String(item.name || item.productId)))
      continue
    }
    const stock = Number(row.stock) || 0
    if (stock <= 0) {
      problems.push(`${row.name || item.name} is out of stock`)
      continue
    }
    const moq = getProductMoq({ moq: Number(row.moq) || 1 })
    if (qty < moq) {
      problems.push(`${row.name} requires a minimum of ${moq}`)
      continue
    }
    addDemand(item.productId, qty, String(row.name || item.name))

    const basePrice = Math.round(Number(row.price) || 0)
    const discountPct = Math.min(100, Math.max(0, Number(row.discount_pct) || 0))
    const tiers = normalizePriceTiers(row.price_tiers as never, basePrice)
    const allowed = allowedSkuPrices(basePrice, row.variants)
    const requestedSku = item.skuPrice != null ? Math.round(Number(item.skuPrice)) : basePrice
    const skuPrice = allowed.has(requestedSku) ? requestedSku : basePrice

    originalTotal += productOriginalUnit(row, item.skuPrice) * qty

    const unit = calculateUnitPrice({
      basePrice,
      skuPrice,
      quantity: qty,
      priceTiers: tiers,
      discountPct,
    })

    const cats = Array.isArray(row.categories) ? (row.categories as string[]).filter(Boolean) : []
    const category = cats[0] || String(row.category || item.category || "")

    lines.push({
      productId: item.productId,
      name: String(row.name || item.name),
      image: String(row.image_url || "/placeholder.svg"),
      category,
      price: unit,
      quantity: qty,
    })
  }

  for (const [pid, { need, name }] of stockDemand) {
    const row = productsById.get(pid)
    const available = Number(row?.stock) || 0
    if (need > available) problems.push(stockShortMessage(name, available, need))
  }

  return { lines, originalTotal, problems }
}
