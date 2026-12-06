import { test, expect } from "@playwright/test"
import {
  DEFAULT_DELIVERY_SETTINGS,
  isSaleActive,
  normaliseDeliverySettings,
  type DeliverySettings,
} from "../lib/delivery/settings"
import {
  IBADAN_OPTION,
  gigFallbackFee,
  ibadanOptions,
  isFreeDelivery,
  manualQualifiesForFree,
  resolveZone,
} from "../lib/delivery/rules"
import { dealOriginalUnit, productOriginalUnit } from "../lib/delivery/original-total"
import { approxNigeriaLocation } from "../lib/delivery/geo"

/**
 * The client's delivery test cases (HAYDA delivery note, Dec 2026), against the pure rules.
 * No browser: these exercise lib/delivery/*, which /api/shipping/quote and /api/orders share.
 * Amounts are ORIGINAL-price items totals; sale prices and discount codes don't change them.
 */

const S = DEFAULT_DELIVERY_SETTINGS
const DURING_SALE = new Date("2026-12-10T12:00:00Z")
const AFTER_SALE = new Date("2026-12-17T12:00:00Z")

const ibadanFee = (total: number, now = DURING_SALE, settings = S) => {
  const opts = ibadanOptions(total, settings, now)
  expect(opts).toHaveLength(1)
  return opts[0].feeNgn
}

test.describe("client delivery test cases", () => {
  test("1. Ibadan, ₦20,000: ₦3,000", () => expect(ibadanFee(20_000)).toBe(3000))
  test("2. Ibadan, ₦50,000 (not above): ₦3,000", () => expect(ibadanFee(50_000)).toBe(3000))
  test("3. Ibadan, ₦50,001: free", () => expect(ibadanFee(50_001)).toBe(0))
  test("4. Ibadan, ₦52,000 with a discount code: free (code ignored)", () =>
    expect(ibadanFee(52_000)).toBe(0))

  test("5. Lagos, ₦20,000: GIG live rate (not free)", () => {
    expect(resolveZone({ country: "Nigeria", state: "Lagos" }, S)).toBe("gig")
    expect(isFreeDelivery("gig", 20_000, S, DURING_SALE)).toBe(false)
  })
  test("6. Lagos, ₦100,001: free", () => expect(isFreeDelivery("gig", 100_001, S, DURING_SALE)).toBe(true))
  test("6b. Lagos, exactly ₦100,000: pays", () =>
    expect(isFreeDelivery("gig", 100_000, S, DURING_SALE)).toBe(false))
  test("7. Lagos, ₦105,000 with a discount code: free", () =>
    expect(isFreeDelivery("gig", 105_000, S, DURING_SALE)).toBe(true))

  test("8. GIG unavailable: fallback price (state price beats default)", () => {
    const settings = normaliseDeliverySettings({
      ...S,
      gigFallback: { defaultFeeNgn: 6000, byState: { Lagos: 4500 } },
    })
    expect(gigFallbackFee(settings, "Lagos")).toBe(4500)
    expect(gigFallbackFee(settings, "Kano")).toBe(6000)
    expect(gigFallbackFee(S, "Kano")).toBeNull() // none set: checkout asks to retry
  })

  test("10. After the sale end date: sale rules off, Standard/Express return", () => {
    expect(isSaleActive(S, AFTER_SALE)).toBe(false)
    const opts = ibadanOptions(200_000, S, AFTER_SALE)
    expect(opts.map(o => [o.id, o.feeNgn])).toEqual([
      [IBADAN_OPTION.standard, 1500],
      [IBADAN_OPTION.express, 3500],
    ])
    expect(opts.map(o => o.eta)).toEqual(["2 to 5 working days", "Same or next working day"])
    expect(isFreeDelivery("gig", 200_000, S, AFTER_SALE)).toBe(false)
  })

  test("11. Ibadan, ₦60,000 at original prices with sale prices applied: free", () => {
    // ₦60,000 product on 25% sale: the original price counts toward the threshold.
    const unit = productOriginalUnit({ price: 60_000, variants: [] })
    expect(unit).toBe(60_000)
    expect(ibadanFee(unit * 1)).toBe(0)
  })

  test("12. Lagos, ₦120,000 at original prices with sale prices applied: free", () => {
    const total = productOriginalUnit({ price: 40_000 }) * 3
    expect(total).toBe(120_000)
    expect(isFreeDelivery("gig", total, S, DURING_SALE)).toBe(true)
  })
})

test.describe("zones and dates", () => {
  test("Oyo: Ibadan LGAs get Ibadan rates; the rest of Oyo is arranged after the order", () => {
    expect(resolveZone({ country: "Nigeria", state: "Oyo", lga: "Ibadan North" }, S)).toBe("ibadan")
    expect(resolveZone({ country: "Nigeria", state: "Oyo", lga: "akinyele" }, S)).toBe("ibadan")
    expect(resolveZone({ country: "Nigeria", state: "Oyo", lga: "Elsewhere in Oyo State" }, S)).toBe("manual")
    expect(resolveZone({ country: "Nigeria", state: "Oyo", lga: "" }, S)).toBe("manual")
    // An Ibadan LGA name outside Oyo State is not Ibadan.
    expect(resolveZone({ country: "Nigeria", state: "Lagos", lga: "Ibadan North" }, S)).toBe("gig")
    expect(resolveZone({ country: "Ghana", state: "Accra" }, S)).toBe("manual")
  })

  test("An LGA the owner removes stops getting Ibadan rates", () => {
    const settings: DeliverySettings = normaliseDeliverySettings({
      ...S,
      ibadanAreas: S.ibadanAreas.filter(l => l.lga !== "Ido"),
    })
    expect(resolveZone({ country: "Nigeria", state: "Oyo", lga: "Ido" }, settings)).toBe("manual")
  })

  test("Arranged-after-order orders are flagged free over the other-states threshold during the sale", () => {
    expect(manualQualifiesForFree("Nigeria", 100_001, S, DURING_SALE)).toBe(true)
    expect(manualQualifiesForFree("Nigeria", 100_000, S, DURING_SALE)).toBe(false)
    expect(manualQualifiesForFree("Nigeria", 200_000, S, AFTER_SALE)).toBe(false)
    expect(manualQualifiesForFree("Ghana", 200_000, S, DURING_SALE)).toBe(false)
  })

  test("Sale ends at midnight Lagos time after the last day", () => {
    expect(isSaleActive(S, new Date("2026-12-16T22:59:59Z"))).toBe(true) // 23:59:59 WAT, 16 Dec
    expect(isSaleActive(S, new Date("2026-12-16T23:00:00Z"))).toBe(false) // 00:00 WAT, 17 Dec
  })

  test("Owner switches: disabled, or a future start date, means no sale rules", () => {
    const off = normaliseDeliverySettings({ ...S, sale: { ...S.sale, enabled: false } })
    expect(isSaleActive(off, DURING_SALE)).toBe(false)
    expect(ibadanOptions(200_000, off, DURING_SALE)).toHaveLength(2)
    const later = normaliseDeliverySettings({ ...S, sale: { ...S.sale, startsOn: "2026-12-12" } })
    expect(isSaleActive(later, DURING_SALE)).toBe(false)
  })

  test("Variant and deal original prices", () => {
    const row = { price: 10_000, variants: [{ price: 15_000 }] }
    expect(productOriginalUnit(row, 15_000)).toBe(15_000)
    expect(productOriginalUnit(row, 1)).toBe(10_000) // unknown price -> base
    expect(dealOriginalUnit({ original_price: 30_000 })).toBe(30_000)
    expect(dealOriginalUnit({ items: [{ price: 5000 }, { price: 7000 }] })).toBe(12_000)
  })

  test("Home-delivery coordinates: checkout state names, including the capital", () => {
    // Checkout sends country-state-city names; the capital is "Abuja Federal Capital Territory".
    const abuja = approxNigeriaLocation("Abuja Federal Capital Territory", "Abuja")
    expect(abuja?.Latitude).toBeCloseTo(9.06, 0)
    expect(approxNigeriaLocation("FCT", "")).not.toBeNull()
    // A town that isn't listed falls back to the state's centre.
    expect(approxNigeriaLocation("Lagos", "Other (not listed)")).toEqual({ Latitude: 6.5243793, Longitude: 3.3792057 })
    expect(approxNigeriaLocation("Atlantis", "Nowhere")).toBeNull()
  })

  test("Malformed stored settings fall back field by field", () => {
    const s = normaliseDeliverySettings({ standardFeeNgn: "abc", sale: { endsOn: "16/12/2026" }, ibadanAreas: [] })
    expect(s.standardFeeNgn).toBe(1500)
    expect(s.sale.endsOn).toBe("2026-12-16")
    expect(s.ibadanAreas.length).toBe(S.ibadanAreas.length)
  })
})
