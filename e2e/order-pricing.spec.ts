import { test, expect } from "@playwright/test"
import {
  priceOrderLines,
  stockShortMessage,
  unavailableMessage,
  type PricingItem,
} from "../lib/order-pricing"

/**
 * The shared order pricer (checkout and the owner's "New order"), against synthetic rows.
 * No browser: priceOrderLines is pure; the database reads live in loadPricingRows.
 */

type Row = Record<string, unknown>

const product = (id: string, extra: Row = {}): Row => ({
  id,
  name: `Product ${id}`,
  price: 10_000,
  discount_pct: 0,
  price_tiers: [],
  moq: 1,
  stock: 10,
  is_published: true,
  image_url: `/img/${id}.png`,
  category: "Cleansers",
  categories: [],
  variants: null,
  ...extra,
})

const rows = (...list: Row[]) => new Map(list.map(r => [String(r.id), r]))
const item = (productId: string, quantity = 1, extra: Partial<PricingItem> = {}): PricingItem => ({
  productId,
  name: "",
  category: "",
  quantity,
  ...extra,
})
const NO_DEALS = new Map<string, Row>()

test.describe("priceOrderLines", () => {
  test("plain product: list price, category and image from the row", () => {
    const r = priceOrderLines([item("a", 2)], rows(product("a")), NO_DEALS)
    expect(r.problems).toEqual([])
    expect(r.lines).toEqual([
      { productId: "a", name: "Product a", image: "/img/a.png", category: "Cleansers", price: 10_000, quantity: 2 },
    ])
    expect(r.originalTotal).toBe(20_000)
  })

  test("size: the variant's list price is used, and an unknown price falls back to the base", () => {
    const row = product("v", {
      price: 8_000,
      variants: [
        { label: "50 ml", price: 8_000 },
        { label: "100 ml", price: 14_000 },
      ],
    })
    const big = priceOrderLines([item("v", 1, { skuPrice: 14_000 })], rows(row), NO_DEALS)
    expect(big.lines[0].price).toBe(14_000)
    expect(big.originalTotal).toBe(14_000)

    const forged = priceOrderLines([item("v", 1, { skuPrice: 1 })], rows(row), NO_DEALS)
    expect(forged.lines[0].price).toBe(8_000)
    expect(forged.originalTotal).toBe(8_000)
  })

  test("price tier: the quantity discount applies from its quantity", () => {
    const row = product("t", { price: 5_000, price_tiers: [{ qty: 3, value: 500 }] })
    expect(priceOrderLines([item("t", 2)], rows(row), NO_DEALS).lines[0].price).toBe(5_000)
    const three = priceOrderLines([item("t", 3)], rows(row), NO_DEALS)
    expect(three.lines[0].price).toBe(4_500)
    expect(three.originalTotal).toBe(15_000)
  })

  test("percentage discount: lowers the price, not the original total", () => {
    const row = product("d", { price: 20_000, discount_pct: 10 })
    const r = priceOrderLines([item("d")], rows(row), NO_DEALS)
    expect(r.lines[0].price).toBe(18_000)
    expect(r.originalTotal).toBe(20_000)
  })

  test("deal: sale price from the discount, stock taken from its component products", () => {
    const deal: Row = {
      id: "d1",
      title: "Duo",
      image_url: "/img/duo.png",
      original_price: 20_000,
      discount_pct: 25,
      price: 0,
      is_active: true,
      items: [{ productId: "c", name: "Component", qty: 2, price: 10_000 }],
    }
    const dealsById = new Map([["d1", deal]])
    const ok = priceOrderLines([item("deal__d1", 1)], rows(product("c", { stock: 2 })), dealsById)
    expect(ok.problems).toEqual([])
    expect(ok.lines).toEqual([
      { productId: "deal__d1", name: "Duo", image: "/img/duo.png", category: "Deal", price: 15_000, quantity: 1 },
    ])
    expect(ok.originalTotal).toBe(20_000)

    const short = priceOrderLines([item("deal__d1", 2)], rows(product("c", { stock: 2 })), dealsById)
    expect(short.problems).toEqual([stockShortMessage("Product c", 2, 4)])
  })

  test("unpublished or archived product: refused with the shared words", () => {
    const hidden = priceOrderLines(
      [item("u", 1, { name: "Old Toner" })],
      rows(product("u", { is_published: false })),
      NO_DEALS,
    )
    expect(hidden.problems).toEqual([unavailableMessage("Old Toner")])
    expect(hidden.problems).toEqual(["Old Toner is unavailable"])
    expect(hidden.lines).toEqual([])

    const archived = priceOrderLines([item("u")], rows(product("u", { is_archived: true })), NO_DEALS)
    expect(archived.problems).toEqual(["u is unavailable"])

    const missing = priceOrderLines([item("nope")], rows(), NO_DEALS)
    expect(missing.problems).toEqual(["nope is unavailable"])
  })

  test("stock shortage: counted across lines, in the shared words", () => {
    const row = product("s", { stock: 2 })
    const one = priceOrderLines([item("s", 3)], rows(row), NO_DEALS)
    expect(one.problems).toEqual(["Product s only has 2 left (you need 3)"])
    expect(one.problems).toEqual([stockShortMessage("Product s", 2, 3)])

    const twoLines = priceOrderLines([item("s", 2), item("s", 1)], rows(row), NO_DEALS)
    expect(twoLines.problems).toEqual(["Product s only has 2 left (you need 3)"])

    const out = priceOrderLines([item("z")], rows(product("z", { stock: 0 })), NO_DEALS)
    expect(out.problems).toEqual(["Product z is out of stock"])
  })

  test("minimum order quantity is enforced", () => {
    const r = priceOrderLines([item("m", 2)], rows(product("m", { moq: 6 })), NO_DEALS)
    expect(r.problems).toEqual(["Product m requires a minimum of 6"])
  })

  test("a mixed order adds up lines and original total", () => {
    const list = [
      product("a"),
      product("d", { price: 20_000, discount_pct: 10 }),
      product("t", { price: 5_000, price_tiers: [{ qty: 3, value: 500 }] }),
    ]
    const r = priceOrderLines([item("a", 2), item("d"), item("t", 3)], rows(...list), NO_DEALS)
    expect(r.problems).toEqual([])
    expect(r.lines.map(l => [l.productId, l.price, l.quantity])).toEqual([
      ["a", 10_000, 2],
      ["d", 18_000, 1],
      ["t", 4_500, 3],
    ])
    expect(r.lines.reduce((s, l) => s + l.price * l.quantity, 0)).toBe(51_500)
    expect(r.originalTotal).toBe(55_000)
  })
})
