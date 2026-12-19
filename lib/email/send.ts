import { emailFrom, emailTo, getResend, NEWSLETTER_PROMO_CODE } from "./client"
import {
  contactNotifyHtml,
  deliveryFeePaidNotifyHtml,
  deliveryFeeRequestHtml,
  directOrderSavedHtml,
  doublePaymentNotifyHtml,
  orderConfirmationHtml,
  orderFulfilledHtml,
  orderShippedHtml,
  rewardPromoHtml,
  welcomeHtml,
  wholesaleNotifyHtml,
  type OrderEmailItem,
} from "./templates"
import { PRIVATE_CODE_MESSAGES } from "@/lib/private-codes"
import { buildCampaignMessage, buildWelcomeMessage, type CampaignDraft } from "@/lib/newsletter/render"

async function send(opts: {
  to: string
  subject: string
  html: string
  replyTo?: string
  headers?: Record<string, string>
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const resend = getResend()
  if (!resend) {
    console.warn("[email] RESEND_API_KEY missing — skip:", opts.subject)
    return { ok: true, skipped: true }
  }
  if (!opts.to) {
    console.warn("[email] No recipient — skip:", opts.subject)
    return { ok: true, skipped: true }
  }

  const { error } = await resend.emails.send({
    from: emailFrom(),
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    replyTo: opts.replyTo,
    headers: opts.headers,
  })

  if (error) {
    const msg =
      typeof error === "object" && error && "message" in error
        ? String((error as { message: string }).message)
        : String(error)
    console.error("[email] send failed:", msg)
    return { ok: false, error: msg }
  }
  return { ok: true }
}

export async function sendOrderConfirmation(opts: {
  to: string
  name: string
  reference: string
  items: OrderEmailItem[]
  total: number
  shippingMethod: string
  deliveryLine?: string
}) {
  return send({
    to: opts.to,
    subject: `Thank you for your order: ${opts.reference}`,
    html: orderConfirmationHtml(opts),
  })
}

export async function sendDirectOrderSaved(opts: {
  to: string
  name: string
  reference: string
  items: OrderEmailItem[]
  total: number
  deliveryLine?: string
  whatsAppUrl?: string
}) {
  return send({
    to: opts.to,
    subject: PRIVATE_CODE_MESSAGES.directEmailSubject(opts.reference),
    html: directOrderSavedHtml(opts),
  })
}

export async function sendOrderShipped(opts: {
  to: string
  name: string
  reference: string
  items?: OrderEmailItem[]
  waybill?: string
  pickupTerminal?: string
  /** An order the customer collects: ready to collect, not on its way. */
  readyToCollect?: boolean
}) {
  return send({
    to: opts.to,
    subject: opts.readyToCollect
      ? PRIVATE_CODE_MESSAGES.readyToCollectSubject(opts.reference)
      : `Your order is on its way: ${opts.reference}`,
    html: orderShippedHtml(opts),
  })
}

export async function sendOrderFulfilled(opts: {
  to: string
  name: string
  reference: string
  items?: OrderEmailItem[]
  /** An order the customer collected: says collected, not delivered. */
  collected?: boolean
}) {
  return send({
    to: opts.to,
    subject: opts.collected ? PRIVATE_CODE_MESSAGES.collectedSubject(opts.reference) : `Delivered: ${opts.reference}`,
    html: orderFulfilledHtml(opts),
  })
}

export async function sendWelcome(opts: { to: string; name: string }) {
  return send({
    to: opts.to,
    subject: "Welcome to HAYDA SKINCo.",
    html: welcomeHtml(opts),
  })
}

export async function sendRewardPromo(opts: {
  to: string
  name: string
  promoCode: string
  discountNgn: number
}) {
  return send({
    to: opts.to,
    subject: `Your reward code: ${opts.promoCode}`,
    html: rewardPromoHtml(opts),
  })
}

export async function sendNewsletterWelcome(opts: {
  to: string
  promoCode?: string
  unsubscribeToken: string
}) {
  return send(
    buildWelcomeMessage({
      to: opts.to,
      promoCode: opts.promoCode ?? NEWSLETTER_PROMO_CODE,
      unsubscribeToken: opts.unsubscribeToken,
    }),
  )
}

/** One campaign email (the owner's test send). Bulk sends go through lib/newsletter/campaign.ts. */
export async function sendCampaignEmail(opts: {
  to: string
  draft: CampaignDraft
  unsubscribeToken: string
}) {
  return send(buildCampaignMessage(opts.draft, opts.to, opts.unsubscribeToken))
}

export async function sendContactNotify(opts: {
  name: string
  email: string
  phone: string
  topic: string
  orderNumber: string
  message: string
}) {
  return send({
    to: emailTo(),
    subject: `Contact: ${opts.topic} from ${opts.name}`,
    html: contactNotifyHtml(opts),
    replyTo: opts.email,
  })
}

export async function sendWholesaleNotify(opts: {
  name: string
  business: string
  email: string
  phone: string
  type: string
  volume: string
  message: string
}) {
  return send({
    to: emailTo(),
    subject: `Wholesale: ${opts.business}`,
    html: wholesaleNotifyHtml(opts),
    replyTo: opts.email,
  })
}

export async function sendDeliveryFeeRequest(opts: {
  to: string
  name: string
  reference: string
  amountNgn: number
  note?: string
  payUrl: string
}) {
  return send({
    to: opts.to,
    subject: `Delivery fee for your order: ${opts.reference}`,
    html: deliveryFeeRequestHtml(opts),
  })
}

export async function sendDeliveryFeePaidNotify(opts: { reference: string; amountNgn: number; paymentReference: string }) {
  return send({
    to: emailTo(),
    subject: `Delivery fee paid: ${opts.reference}`,
    html: deliveryFeePaidNotifyHtml(opts),
  })
}

export async function sendDoublePaymentNotify(opts: { reference: string; amountNgn: number; paymentReference: string }) {
  return send({
    to: emailTo(),
    subject: `Order ${opts.reference} was paid twice`,
    html: doublePaymentNotifyHtml(opts),
  })
}
