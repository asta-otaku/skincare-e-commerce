/**
 * Cart lines keep a copy of the product as it was when added. The order route always charges
 * today's price, so the cart re-reads prices (with stock) and shows the shopper what changed
 * instead of letting the total jump at Paystack.
 */
import type { Product } from "@/lib/products"
import { getUnitPriceForQuantity } from "@/lib/products"
import { isDealCartId } from "@/lib/deals"
import type { CartItem } from "@/lib/supabase/cart"

export type PriceChange = {
  id: string
  name: string
  /** Unit price the shopper last saw. */
  before: number
  /** Unit price they will be charged now. */
  after: number
}

type Priced = Pick<Product, "price" | "listPrice" | "skuPrice" | "priceTiers" | "discountPct">

export function cartUnitPrice(item: Priced, quantity: number): number {
  const basePrice = item.listPrice ?? item.price
  return getUnitPriceForQuantity(
    {
      price: basePrice,
      listPrice: basePrice,
      skuPrice: item.skuPrice ?? basePrice,
      priceTiers: item.priceTiers,
      discountPct: item.discountPct,
    },
    quantity,
  )
}

/** The size the shopper picked: the stored label, else the saved size whose price matches. */
export function selectedVariantLabel(item: CartItem): string | undefined {
  if (item.variantLabel) return item.variantLabel
  const sku = item.skuPrice
  if (sku == null || !item.variants?.length) return undefined
  return item.variants.find(v => Math.round(Number(v.price)) === Math.round(Number(sku)))?.label
}

function sameTiers(a: Product["priceTiers"], b: Product["priceTiers"]): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? [])
}

/**
 * Re-price cart lines from live catalogue records (keyed by cart line id).
 * Lines with no live record are left alone: the stock check already flags them.
 * `dirty` lists lines whose stored pricing changed, so signed-in carts can be saved again.
 */
export function applyLivePrices(
  items: CartItem[],
  live: Record<string, Product>,
): { items: CartItem[]; changes: PriceChange[]; dirty: string[] } {
  const changes: PriceChange[] = []
  const dirty: string[] = []

  const next = items.map(item => {
    const fresh = live[item.id]
    if (!fresh) return item

    const basePrice = Math.round(Number(fresh.listPrice ?? fresh.price) || 0)
    if (basePrice <= 0) return item

    let skuPrice = basePrice
    let variantLabel: string | undefined
    if (!isDealCartId(item.id)) {
      const label = selectedVariantLabel(item)
      const match = label ? fresh.variants?.find(v => v.label === label) : undefined
      if (match && Number(match.price) > 0) {
        skuPrice = Math.round(Number(match.price))
        variantLabel = match.label
      }
      // A size that no longer exists falls back to the base price, as the order route does.
    }

    const updated: CartItem = {
      ...item,
      listPrice: basePrice,
      skuPrice,
      variantLabel,
      discountPct: fresh.discountPct,
      priceTiers: fresh.priceTiers,
      moq: isDealCartId(item.id) ? item.moq : fresh.moq ?? item.moq,
      variants: isDealCartId(item.id) ? item.variants : fresh.variants,
    }
    const before = cartUnitPrice(item, item.quantity)
    const after = cartUnitPrice(updated, item.quantity)
    updated.price = after

    const oldBase = item.listPrice ?? item.price
    if (
      before !== after ||
      oldBase !== basePrice ||
      (item.skuPrice ?? oldBase) !== skuPrice ||
      (item.discountPct ?? 0) !== (fresh.discountPct ?? 0) ||
      !sameTiers(item.priceTiers, fresh.priceTiers) ||
      item.variantLabel !== variantLabel
    ) {
      dirty.push(item.id)
    }
    if (before !== after) changes.push({ id: item.id, name: item.name, before, after })
    return updated
  })

  return { items: next, changes, dirty }
}

/** Keep the first price the shopper saw and the latest one; drop lines that went back. */
export function mergePriceChanges(prev: PriceChange[], incoming: PriceChange[]): PriceChange[] {
  const byId = new Map(prev.map(c => [c.id, c]))
  for (const c of incoming) {
    const earlier = byId.get(c.id)
    byId.set(c.id, earlier ? { ...c, before: earlier.before } : c)
  }
  return [...byId.values()].filter(c => c.before !== c.after)
}
