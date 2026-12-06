/**
 * The "original-price items total" used for the free-delivery check: each line's regular
 * unit price x quantity, before sale prices, volume tiers and discount codes.
 *
 * The per-line helpers are shared with /api/orders so the quote and the order agree.
 */

import type { SupabaseClient } from "@supabase/supabase-js"
import { bareDealId, isDealCartId } from "@/lib/deals"

/** The list prices a shopper may legitimately send for a product (base + variants). */
export function allowedSkuPrices(basePrice: number, variants: unknown): Set<number> {
  const allowed = new Set<number>([Math.round(basePrice)])
  if (!Array.isArray(variants)) return allowed
  for (const entry of variants) {
    const v = (entry ?? {}) as { price?: unknown; listPrice?: unknown }
    const p = Math.round(Number(v.price ?? v.listPrice ?? NaN))
    if (Number.isFinite(p) && p > 0) allowed.add(p)
  }
  return allowed
}

/** Regular unit price of a product line: the chosen variant's list price, else the base price. */
export function productOriginalUnit(
  row: { price?: unknown; variants?: unknown },
  requestedSkuPrice?: number,
): number {
  const base = Math.round(Number(row.price) || 0)
  const requested = requestedSkuPrice != null ? Math.round(Number(requestedSkuPrice)) : base
  return allowedSkuPrices(base, row.variants).has(requested) ? requested : base
}

/** Regular price of a deal bundle: its stored original price, else the sum of its items. */
export function dealOriginalUnit(deal: { original_price?: unknown; items?: unknown }): number {
  const stored = Number(deal.original_price)
  if (stored > 0) return Math.round(stored)
  const items = Array.isArray(deal.items) ? (deal.items as { price?: unknown }[]) : []
  return Math.round(items.reduce((s, i) => s + Number(i.price || 0), 0))
}

export type TotalLine = { productId: string; quantity: number; skuPrice?: number }

/**
 * Original-price total for a cart, read from the database (client prices are ignored).
 * Unknown products count as 0: the order route rejects them anyway.
 */
export async function originalItemsTotal(db: SupabaseClient, lines: TotalLine[]): Promise<number> {
  const productIds = [...new Set(lines.filter(l => !isDealCartId(l.productId)).map(l => l.productId))]
  const dealIds = [
    ...new Set(lines.filter(l => isDealCartId(l.productId)).map(l => bareDealId(l.productId))),
  ]
  const [products, deals] = await Promise.all([
    productIds.length
      ? db.from("products").select("id, price, variants").in("id", productIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    dealIds.length
      ? db.from("deals").select("id, original_price, items").in("id", dealIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ])
  const productById = new Map((products.data ?? []).map(r => [String(r.id), r]))
  const dealById = new Map((deals.data ?? []).map(r => [String(r.id), r]))

  let total = 0
  for (const l of lines) {
    if (isDealCartId(l.productId)) {
      const deal = dealById.get(bareDealId(l.productId))
      if (deal) total += dealOriginalUnit(deal) * l.quantity
    } else {
      const row = productById.get(l.productId)
      if (row) total += productOriginalUnit(row, l.skuPrice) * l.quantity
    }
  }
  return total
}
