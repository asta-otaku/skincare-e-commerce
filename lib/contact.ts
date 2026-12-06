/** Contact form topics (components/contact-form.tsx), validated again in app/api/contact. */
export const CONTACT_TOPICS = ["Product advice", "Order or delivery", "Returns", "Wholesale", "Other"] as const

export type ContactTopic = (typeof CONTACT_TOPICS)[number]

export function isContactTopic(value: string): value is ContactTopic {
  return (CONTACT_TOPICS as readonly string[]).includes(value)
}

/** Longest phone number and order number accepted (after trimming). */
export const CONTACT_PHONE_MAX = 32
export const CONTACT_ORDER_MAX = 40

/**
 * Text stored in contact_submissions.message. The table has no phone or order columns (and this
 * change adds no migration), so the optional fields go first as labelled lines, then the message.
 */
export function contactStoredMessage(opts: { phone: string; orderNumber: string; message: string }): string {
  const lines = [
    opts.phone ? `Phone: ${opts.phone}` : "",
    opts.orderNumber ? `Order number: ${opts.orderNumber}` : "",
  ].filter(Boolean)
  return lines.length ? `${lines.join("\n")}\n\n${opts.message}` : opts.message
}
