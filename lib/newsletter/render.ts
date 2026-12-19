import { ctaButton, escapeHtml, heroBand, layout, newsletterWelcomeHtml, paragraph } from "@/lib/email/templates"
import { getSiteUrl } from "@/lib/site"
import { unsubscribeHeaders, unsubscribePageUrl } from "./tokens"

/** What the owner writes. Stored as newsletter_campaigns.content. */
export type CampaignContent = {
  eyebrow: string
  title: string
  body: string
  buttonLabel: string
  buttonUrl: string
  imageUrl: string
}

export type CampaignDraft = {
  subject: string
  preheader: string
  content: CampaignContent
}

export const EMPTY_CONTENT: CampaignContent = {
  eyebrow: "",
  title: "",
  body: "",
  buttonLabel: "",
  buttonUrl: "",
  imageUrl: "",
}

/** Stored content back into the shape the renderer needs, whatever is in the column. */
export function readContent(raw: unknown): CampaignContent {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const text = (k: keyof CampaignContent) => (typeof o[k] === "string" ? (o[k] as string) : EMPTY_CONTENT[k])
  return {
    eyebrow: text("eyebrow"),
    title: text("title"),
    body: text("body"),
    buttonLabel: text("buttonLabel"),
    buttonUrl: text("buttonUrl"),
    imageUrl: text("imageUrl"),
  }
}

/** A button link may be a full https address or a path on the shop ("/offers"). */
function absoluteLink(url: string): string {
  return url.startsWith("/") ? `${getSiteUrl()}${url}` : url
}

/** Blank lines separate paragraphs; single line breaks stay inside one. */
function bodyHtml(body: string): string {
  return body
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => paragraph(escapeHtml(p).replace(/\n/g, "<br />")))
    .join("")
}

/** The email, built with the same layout as the order and welcome emails. */
export function renderCampaignHtml(draft: CampaignDraft, unsubscribeUrl: string): string {
  const { content } = draft
  const image = content.imageUrl
    ? `<img src="${escapeHtml(content.imageUrl)}" alt="" width="544" style="display:block;width:100%;max-width:544px;height:auto;margin:0 0 24px;border:0;" />`
    : ""
  const button =
    content.buttonLabel && content.buttonUrl
      ? ctaButton(content.buttonLabel, absoluteLink(content.buttonUrl))
      : ""
  return layout(draft.subject, `${image}${bodyHtml(content.body)}${button}`, {
    preheader: draft.preheader || undefined,
    hero: heroBand({ eyebrow: content.eyebrow, title: content.title }),
    unsubscribeUrl,
  })
}

/** One outgoing campaign email: what the sender hands to Resend, with the per-person link and headers. */
export function buildCampaignMessage(draft: CampaignDraft, to: string, unsubscribeToken: string) {
  return {
    to,
    subject: draft.subject,
    html: renderCampaignHtml(draft, unsubscribePageUrl(unsubscribeToken)),
    headers: unsubscribeHeaders(unsubscribeToken),
  }
}

/** The welcome email with its unsubscribe footer link and headers. */
export function buildWelcomeMessage(opts: { to: string; promoCode: string; unsubscribeToken: string }) {
  return {
    to: opts.to,
    subject: "Your 10% off code from HAYDA SKINCo.",
    html: newsletterWelcomeHtml({
      promoCode: opts.promoCode,
      unsubscribeUrl: unsubscribePageUrl(opts.unsubscribeToken),
    }),
    headers: unsubscribeHeaders(opts.unsubscribeToken),
  }
}
