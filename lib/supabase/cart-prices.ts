/**
 * Live prices for cart lines, keyed by cart line id (product id or deal__*).
 * Read alongside live stock whenever the cart opens or checkout loads.
 */
import { createClient } from "@/lib/supabase/client"
import type { Product } from "@/lib/products"
import { products as mockProducts } from "@/lib/products"
import { bareDealId, dealAsProduct, dealCartId, deals as mockDeals, isDealCartId } from "@/lib/deals"
import { rowToProduct } from "@/lib/supabase/products"
import { rowToDeal } from "@/lib/supabase/deals"

const PRODUCT_PRICE_COLUMNS = "id, name, price, discount_pct, price_tiers, moq, variants"
const DEAL_PRICE_COLUMNS = "id, title, items, original_price, discount_pct, price, is_active, tag"

/** Missing or failed reads are left out, so those lines keep their stored prices. */
export async function fetchLivePrices(cartIds: string[]): Promise<Record<string, Product>> {
  const ids = [...new Set(cartIds.filter(Boolean))]
  if (!ids.length) return {}

  const productIds = ids.filter(id => !isDealCartId(id))
  const dealIds = ids.filter(isDealCartId).map(bareDealId)
  const live: Record<string, Product> = {}

  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ? createClient()
    : null

  // Mock mode (no Supabase: local development and the e2e suite) answers from the mock catalogue.
  if (!supabase) {
    for (const id of productIds) {
      const p = mockProducts.find(m => m.id === id)
      if (p) live[id] = p
    }
    for (const id of dealIds) {
      const d = mockDeals.find(m => m.id === id)
      if (d) live[dealCartId(id)] = dealAsProduct(d)
    }
    return live
  }

  const [productsRes, dealsRes] = await Promise.all([
    productIds.length
      ? supabase.from("products").select(PRODUCT_PRICE_COLUMNS).in("id", productIds)
      : Promise.resolve({ data: [], error: null }),
    dealIds.length
      ? supabase.from("deals").select(DEAL_PRICE_COLUMNS).in("id", dealIds)
      : Promise.resolve({ data: [], error: null }),
  ])

  if (productsRes.error) console.error("[cart] live prices:", productsRes.error.message)
  for (const row of productsRes.data ?? []) {
    const product = rowToProduct(row)
    if (Number(product.price) > 0) live[String(row.id)] = product
  }

  if (dealsRes.error) console.error("[cart] live deal prices:", dealsRes.error.message)
  for (const row of dealsRes.data ?? []) {
    const product = dealAsProduct(rowToDeal(row))
    if (Number(product.price) > 0) live[dealCartId(String(row.id))] = product
  }

  return live
}
