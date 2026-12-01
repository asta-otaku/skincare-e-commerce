/**
 * Shared storefront copy: the one source for delivery wording.
 *
 * Two delivery zones (see lib/gig/shipping.ts):
 * - Outside Oyo State: GIG Logistics terminal pickup, priced live and paid at checkout.
 * - Oyo / Ibadan: arranged manually after the order (no fee at checkout; the team contacts
 *   the customer). The DELIVERY_LINE_LABEL / DELIVERY_EMAIL_LINE below cover this manual case.
 * Pre-checkout surfaces (PDP, cart, banners) don't know the destination yet, so their wording
 * is zone-neutral. Do not promise free delivery, a flat fee, or a timeframe. Edit here, not in
 * the pages.
 *
 * Exports:
 * - DELIVERY_SHORT          short line for banners, cards and summaries
 * - DELIVERY_NOTE           full sentence shown pre-checkout and for the manual (Oyo) zone
 * - DELIVERY_LINE_LABEL     order-summary line value when no fee applies (manual zone)
 * - DELIVERY_EMAIL_LINE     confirmation-email sentence for manual (Oyo) orders
 * - ANNOUNCEMENT_MESSAGES   rotating announcement bar
 * - SOCIAL_URLS / SOCIAL_LINKS
 */

export const DELIVERY_SHORT = "Delivery options shown at checkout"

export const DELIVERY_NOTE =
  "Delivery options are shown at checkout. For destinations outside Oyo State, pick up at a GIG Logistics terminal (fee shown at checkout); for Ibadan orders, our team will contact you to arrange delivery after your order."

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

export const ANNOUNCEMENT_MESSAGES = [
  // Shown until launch; delete this line when the site is finished.
  "Launching soon. We're still working on the site",
  "Authentic products",
  "Pay securely with Paystack",
  "Combo deals",
] as const
