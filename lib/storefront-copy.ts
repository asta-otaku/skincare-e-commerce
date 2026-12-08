import { DELIVERY_TIMES, type DeliverySettings } from "@/lib/delivery/settings"
import { formatPrice } from "@/lib/products"

/**
 * Shared storefront copy: the one source for delivery wording.
 *
 * Delivery zones and fees: lib/delivery/rules.ts. Owner-editable settings (Ibadan areas,
 * fees, sale dates): Admin → Delivery. Delivery times: DELIVERY_TIMES in
 * lib/delivery/settings.ts (shown at checkout, in order emails and in the FAQs).
 * - Ibadan (owner's LGA list): the owner's rider. Standard or Express; a flat fee during a sale.
 * - Other states: GIG Logistics, home delivery or terminal pickup.
 * - Rest of Oyo State, outside Nigeria, or where GIG can't price: arranged after the order
 *   (DELIVERY_LINE_LABEL / DELIVERY_EMAIL_LINE); the owner contacts the customer.
 * Pre-checkout surfaces (PDP, cart, banners) don't know the destination yet, so their wording
 * stays general. Do not promise free delivery or a fee here, except in the sale announcement,
 * which states the sale's own thresholds from Admin → Delivery. Edit here, not in the pages.
 *
 * Exports:
 * - DELIVERY_SHORT          short line for banners, cards and summaries
 * - DELIVERY_NOTE           one sentence in the cart and on product pages
 * - DELIVERY_DETAILS        how delivery works, in full, on /shipping
 * - DELIVERY_TIMES_NOTE     delivery times, for the FAQs and /shipping only
 * - DELIVERY_LINE_LABEL     order-summary line value when no fee applies (manual zone)
 * - DELIVERY_EMAIL_LINE     confirmation-email sentence for manual orders
 * - ANNOUNCEMENT_MESSAGES   rotating announcement bar
 * - SOCIAL_URLS / SOCIAL_LINKS
 */

export const DELIVERY_SHORT = "Delivery options shown at checkout"

/** Cart and product page (client, Dec 2026: one sentence; the details live on /shipping). */
export const DELIVERY_NOTE = "Shipping and delivery options are shown at checkout based on your location."

/** How delivery works, in full: the /shipping page. */
export const DELIVERY_DETAILS =
  "Delivery options and fees are shown at checkout. In Ibadan, our own rider delivers to your door. Other states use GIG Logistics, with home delivery or pickup at a GIG terminal. For the rest of Oyo State, and anywhere GIG doesn’t reach, we’ll contact you after your order to arrange delivery."

/** Delivery times (client request: same times at checkout, in order emails and in the FAQs). */
export const DELIVERY_TIMES_NOTE = `Ibadan Standard delivery takes ${DELIVERY_TIMES.standard.toLowerCase()} and Express arrives the ${DELIVERY_TIMES.express.toLowerCase()}. Delivery to other states takes ${DELIVERY_TIMES.otherStates.toLowerCase()}. During a sale, delivery fees and timings can differ; checkout always shows the options for your order.`

export const DELIVERY_LINE_LABEL = "Arranged after order"

export const DELIVERY_EMAIL_LINE = "Our team will be in touch to arrange delivery."

export const SOCIAL_URLS = {
  instagram: "https://instagram.com/haydaskinco",
  tiktok: "https://tiktok.com/@haydaskinco",
  facebook: "https://facebook.com/haydaskinco",
} as const

export const SOCIAL_LINKS = [
  { label: "Instagram" as const, href: SOCIAL_URLS.instagram },
  { label: "TikTok" as const, href: SOCIAL_URLS.tiktok },
  { label: "Facebook" as const, href: SOCIAL_URLS.facebook },
]

/** "2026-12-16" → "16th Dec". */
function shortDay(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number)
  const suffix = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]
  return `${d}${suffix} ${month}`
}

/**
 * Announcement while the sale is on (client wording, Dec 2026). The end date and the free
 * delivery thresholds come from Admin → Delivery, so the bar always matches checkout.
 */
export function saleAnnouncement(sale: DeliverySettings["sale"]): string {
  const until = sale.endsOn ? ` until ${shortDay(sale.endsOn)}` : ""
  return (
    `Launch sale${until}. Up to 15% off. Free delivery on orders above ${formatPrice(sale.ibadanFreeAboveNgn)} ` +
    `in Ibadan and above ${formatPrice(sale.otherFreeAboveNgn)} to other states.`
  )
}

/** Always shown; the sale announcement goes first while the sale is on. */
export const ANNOUNCEMENT_MESSAGES = [
  "Authentic products",
  "Pay securely with Paystack",
  "Combo deals",
] as const
