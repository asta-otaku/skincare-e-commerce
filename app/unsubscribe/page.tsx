import type { Metadata } from "next"
import { SITE_HOLDING } from "@/lib/holding"
import { isUnsubscribeToken } from "@/lib/newsletter/tokens"
import { getWhatsAppNumber, whatsAppHref } from "@/lib/whatsapp"
import { UnsubscribeForm } from "./unsubscribe-form"

export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false },
}

/**
 * Opened from the footer of every newsletter email. It only shows a button: opening the link
 * (a mail scanner, a preview) changes nothing. Outside the storefront layout on purpose, so it
 * works while the holding page is on.
 */
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string | string[] }>
}) {
  const { t } = await searchParams
  const token = typeof t === "string" && isUnsubscribeToken(t) ? t : null
  // While the holding page is on, /contact shows the holding page: point to the store's WhatsApp
  // instead, or nowhere when no number is set.
  const contactHref = SITE_HOLDING ? (getWhatsAppNumber() ? whatsAppHref() : null) : "/contact"
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-6 py-16">
      <UnsubscribeForm token={token} contactHref={contactHref} />
    </main>
  )
}
