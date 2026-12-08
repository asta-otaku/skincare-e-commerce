/**
 * The store's WhatsApp number comes only from NEXT_PUBLIC_WHATSAPP_NUMBER (country code
 * included, e.g. 234…). There is no number in code: production builds stop with an error when
 * it is missing (next.config.mjs). Digits only for wa.me and tel: links.
 */
export function getWhatsAppNumber(): string {
  return process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? ""
}

/** Nigerian mobile numbers as +234 xxx xxx xxxx; anything else as +<digits>. */
export function getWhatsAppDisplay(): string {
  const n = getWhatsAppNumber()
  if (n.startsWith("234") && n.length === 13) {
    return `+234 ${n.slice(3, 6)} ${n.slice(6, 9)} ${n.slice(9)}`
  }
  return `+${n}`
}

export function whatsAppHref(text?: string): string {
  const base = `https://wa.me/${getWhatsAppNumber()}`
  if (!text) return base
  return `${base}?text=${encodeURIComponent(text)}`
}
