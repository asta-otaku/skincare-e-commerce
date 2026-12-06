/**
 * Delivery settings the owner edits in Admin → Delivery settings.
 *
 * Stored as one JSON row in public.store_settings (key "delivery"). Every field has a
 * code default, so the store keeps working before the migration is applied or if the
 * row is missing or malformed: `normaliseDeliverySettings` never throws.
 *
 * Client-safe (no server imports). The DB read lives in lib/delivery/settings-server.ts.
 */

export type IbadanLga = { lga: string; areas: string[] }

export type DeliverySettings = {
  /** Ibadan LGAs and their areas. Only these get the Ibadan rider rates. */
  ibadanAreas: IbadanLga[]
  /** Normal Ibadan options (outside a sale). */
  standardFeeNgn: number
  expressFeeNgn: number
  /** Sale / event delivery rules. Active only between the dates, inclusive, in WAT. */
  sale: {
    enabled: boolean
    /** YYYY-MM-DD, first day of the sale (WAT). Empty = already started. */
    startsOn: string
    /** YYYY-MM-DD, last day of the sale (WAT). Empty = no end (stays on while enabled). */
    endsOn: string
    ibadanFlatFeeNgn: number
    /** Free Ibadan delivery when the original-price items total is MORE than this. */
    ibadanFreeAboveNgn: number
    /** Free delivery elsewhere when the original-price items total is MORE than this. */
    otherFreeAboveNgn: number
  }
  /**
   * Used only when GIG's live rate can't be fetched. A state's own price wins over the
   * default. 0 / empty default = no fallback (checkout asks the shopper to try again).
   */
  gigFallback: { defaultFeeNgn: number; byState: Record<string, number> }
}

/** The owner's list (client note, Dec 2026). Editable in admin. */
export const DEFAULT_IBADAN_AREAS: IbadanLga[] = [
  { lga: "Ibadan North", areas: ["Bodija", "Agodi", "Sango", "Mokola", "Samonda", "Agbowo", "UI", "Secretariat", "Ikolaba", "Ashi"] },
  { lga: "Ibadan North-East", areas: ["Iwo Road", "Oje", "Agugu", "Oke-Aremo", "Beere", "Gate", "Orita Aperin"] },
  { lga: "Ibadan North-West", areas: ["Eleyele", "Jericho", "Onireke", "Dugbe", "Inalende"] },
  { lga: "Ibadan South-East", areas: ["Mapo", "Molete", "Orita Challenge", "Academy", "Felele"] },
  { lga: "Ibadan South-West", areas: ["Ring Road", "Oluyole Estate", "Oke-Bola", "Isale-Osi", "Ososami", "Aleshinloye", "Liberty Stadium"] },
  { lga: "Akinyele", areas: ["Moniya", "Ojoo", "Sasa", "Akinyele", "Ajibode", "Ijaye", "Olorisa-Oko"] },
  { lga: "Egbeda", areas: ["Egbeda", "Alakia", "Olodo", "Adegbayi", "Ejioku", "Olubadan Estate"] },
  { lga: "Ido", areas: ["Apete", "Ologuneru", "Ido", "Omi-Adio", "Akufo", "Bakatari"] },
  { lga: "Lagelu", areas: ["Akobo", "Lalupon", "Iyana-Offa", "Arulogun", "Lagun", "Ejioku", "Monatan"] },
  // PENDING client: the Oluyole list was cut off after "Odo-" in the brief.
  { lga: "Oluyole", areas: ["Idi-Ayunre", "Odo-Ona", "Odo-Ona Elewe"] },
  // PENDING client: "Akanran" and "Akaran" may be the same place.
  { lga: "Ona Ara", areas: ["Akanran", "Amuloko", "Olorunsogo", "Gbagi", "Ogbere", "Akaran"] },
]

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
  ibadanAreas: DEFAULT_IBADAN_AREAS,
  standardFeeNgn: 1500,
  expressFeeNgn: 3500,
  sale: {
    enabled: true,
    startsOn: "",
    endsOn: "2026-12-16",
    ibadanFlatFeeNgn: 3000,
    ibadanFreeAboveNgn: 50000,
    otherFreeAboveNgn: 100000,
  },
  gigFallback: { defaultFeeNgn: 0, byState: {} },
}

/** Checkout choice for an Oyo address outside the Ibadan list. */
export const ELSEWHERE_IN_OYO = "Elsewhere in Oyo State"
/** Area choice when a neighbourhood isn't listed (still an Ibadan address). */
export const OTHER_AREA = "Other area in this LGA"

/** Delivery times shown at checkout, in emails and in the FAQs. */
export const DELIVERY_TIMES = {
  standard: "2 to 5 working days",
  express: "Same or next working day",
  otherStates: "2 to 5 working days",
} as const

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function money(v: unknown, d: number): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? n : d
}

function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : ""
}

function dateOr(v: unknown, d: string): string {
  if (v === "" || v === null) return ""
  return typeof v === "string" && DATE_RE.test(v) && !Number.isNaN(Date.parse(v)) ? v : d
}

function normaliseAreas(v: unknown): IbadanLga[] {
  if (!Array.isArray(v)) return DEFAULT_IBADAN_AREAS
  const out: IbadanLga[] = []
  const seenLga = new Set<string>()
  for (const entry of v.slice(0, 60)) {
    if (!entry || typeof entry !== "object") continue
    const lga = text((entry as Record<string, unknown>).lga, 80)
    if (!lga || seenLga.has(lga.toLowerCase())) continue
    seenLga.add(lga.toLowerCase())
    const rawAreas = (entry as Record<string, unknown>).areas
    const seen = new Set<string>()
    const areas = (Array.isArray(rawAreas) ? rawAreas : [])
      .slice(0, 200)
      .map(a => text(a, 80))
      .filter(a => a && !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase()))
    out.push({ lga, areas })
  }
  return out.length ? out : DEFAULT_IBADAN_AREAS
}

/** Coerce any stored/posted value into valid settings, field by field. Never throws. */
export function normaliseDeliverySettings(raw: unknown): DeliverySettings {
  const d = DEFAULT_DELIVERY_SETTINGS
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const s = r.sale && typeof r.sale === "object" ? (r.sale as Record<string, unknown>) : {}
  const g =
    r.gigFallback && typeof r.gigFallback === "object" ? (r.gigFallback as Record<string, unknown>) : {}

  const byState: Record<string, number> = {}
  if (g.byState && typeof g.byState === "object" && !Array.isArray(g.byState)) {
    for (const [k, v] of Object.entries(g.byState as Record<string, unknown>).slice(0, 60)) {
      const name = text(k, 60)
      const fee = money(v, -1)
      if (name && fee > 0) byState[name] = fee
    }
  }

  return {
    ibadanAreas: normaliseAreas(r.ibadanAreas),
    standardFeeNgn: money(r.standardFeeNgn, d.standardFeeNgn),
    expressFeeNgn: money(r.expressFeeNgn, d.expressFeeNgn),
    sale: {
      enabled: typeof s.enabled === "boolean" ? s.enabled : d.sale.enabled,
      startsOn: dateOr(s.startsOn, d.sale.startsOn),
      endsOn: dateOr(s.endsOn, d.sale.endsOn),
      ibadanFlatFeeNgn: money(s.ibadanFlatFeeNgn, d.sale.ibadanFlatFeeNgn),
      ibadanFreeAboveNgn: money(s.ibadanFreeAboveNgn, d.sale.ibadanFreeAboveNgn),
      otherFreeAboveNgn: money(s.otherFreeAboveNgn, d.sale.otherFreeAboveNgn),
    },
    gigFallback: { defaultFeeNgn: money(g.defaultFeeNgn, 0), byState },
  }
}

/** Today's date (YYYY-MM-DD) in Lagos time (WAT, UTC+1, no daylight saving). */
export function watDate(now: Date): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** True while the sale rules apply: enabled, and today (WAT) is within the dates, inclusive. */
export function isSaleActive(settings: DeliverySettings, now: Date = new Date()): boolean {
  const { enabled, startsOn, endsOn } = settings.sale
  if (!enabled) return false
  const today = watDate(now)
  if (startsOn && today < startsOn) return false
  if (endsOn && today > endsOn) return false
  return true
}
