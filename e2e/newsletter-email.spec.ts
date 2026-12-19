import { test, expect } from "@playwright/test"
import type { SupabaseClient } from "@supabase/supabase-js"
import { sendCampaignEmail, sendNewsletterWelcome } from "../lib/email/send"
import { newsletterWelcomeHtml } from "../lib/email/templates"
import { STALE_SENDING_MINUTES, sendCampaignBatch } from "../lib/newsletter/campaign"
import { buildCampaignMessage, buildWelcomeMessage, renderCampaignHtml, EMPTY_CONTENT } from "../lib/newsletter/render"
import { GET as unsubscribeGet } from "../app/api/newsletter/unsubscribe/route"
import {
  createUnsubscribeToken,
  isUnsubscribeToken,
  unsubscribeApiUrl,
  unsubscribeHeaders,
  unsubscribePageUrl,
} from "../lib/newsletter/tokens"
import { ADMIN_WORDS, EMAIL_FOOTER } from "../lib/newsletter/words"

/**
 * Every newsletter email carries an unsubscribe link and the one-click headers.
 * No browser. The senders run for real against a stubbed fetch (nothing leaves the machine) and a
 * fake database object, so these check the payload Resend would receive: the List-Unsubscribe
 * headers, the footer link and the idempotency key. Synthetic token and addresses only.
 */

const TOKEN = "ab".repeat(32)

const campaign = {
  subject: "Sale starts today",
  preheader: "Up to 30% off",
  content: { ...EMPTY_CONTENT, eyebrow: "Sale", title: "Sale starts today", body: "Everything is 30% off." },
}

test.describe("newsletter emails", () => {
  test("campaign email contains the unsubscribe link and footer words", () => {
    const html = renderCampaignHtml(campaign, unsubscribePageUrl(TOKEN))
    expect(html).toContain(`href="${unsubscribePageUrl(TOKEN)}"`)
    expect(html).toContain(EMAIL_FOOTER.text)
    expect(html).toContain(EMAIL_FOOTER.link)
  })

  test("welcome email contains the unsubscribe link when given one", () => {
    const html = newsletterWelcomeHtml({ promoCode: "WELCOME10", unsubscribeUrl: unsubscribePageUrl(TOKEN) })
    expect(html).toContain(`href="${unsubscribePageUrl(TOKEN)}"`)
    expect(html).toContain(EMAIL_FOOTER.text)
  })

  test("the footer line is only added when an unsubscribe link is given", () => {
    const html = newsletterWelcomeHtml({ promoCode: "WELCOME10" })
    expect(html).not.toContain(EMAIL_FOOTER.text)
  })

  test("the send helper's headers allow one-click unsubscribe", () => {
    const headers = unsubscribeHeaders(TOKEN)
    expect(headers["List-Unsubscribe"]).toBe(`<${unsubscribeApiUrl(TOKEN)}>`)
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
    expect(unsubscribeApiUrl(TOKEN)).toContain("/api/newsletter/unsubscribe?t=")
  })

  test("campaign text is escaped, paragraphs split on blank lines", () => {
    const html = renderCampaignHtml(
      { ...campaign, content: { ...campaign.content, body: "One <b>bold</b>\nsame line\n\nTwo" } },
      unsubscribePageUrl(TOKEN),
    )
    expect(html).not.toContain("<b>bold</b>")
    expect(html).toContain("One &lt;b&gt;bold&lt;/b&gt;<br />same line")
    expect(html).toContain("Two")
  })

  test("tokens are 64 hex characters and differ every time", () => {
    const a = createUnsubscribeToken()
    expect(isUnsubscribeToken(a)).toBe(true)
    expect(createUnsubscribeToken()).not.toBe(a)
    expect(isUnsubscribeToken("not-a-token")).toBe(false)
    expect(isUnsubscribeToken(undefined)).toBe(false)
  })
})

type Call = { url: string; headers: Headers; body: unknown }

/** Runs `fn` with a fake Resend key and a stubbed fetch; restores both afterwards. */
async function withStubbedFetch<T>(
  respond: (call: Call) => Response | Promise<Response>,
  fn: (calls: Call[]) => Promise<T>,
): Promise<T> {
  const calls: Call[] = []
  const realFetch = globalThis.fetch
  const realKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = "re_synthetic_key"
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    return respond(call)
  }) as typeof fetch
  try {
    return await fn(calls)
  } finally {
    globalThis.fetch = realFetch
    if (realKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = realKey
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

type Sent = { to: string; html: string; headers: Record<string, string> }

test.describe("what the senders hand to Resend", () => {
  test("message builders carry the footer link and both headers", () => {
    const welcome = buildWelcomeMessage({ to: "ada@example.test", promoCode: "WELCOME10", unsubscribeToken: TOKEN })
    expect(welcome.html).toContain(`href="${unsubscribePageUrl(TOKEN)}"`)
    expect(welcome.headers).toEqual(unsubscribeHeaders(TOKEN))
    expect(welcome.subject).toBe("Your 10% off code from HAYDA SKINCo.")
    expect(welcome.subject).not.toMatch(/[—–]/)
    const message = buildCampaignMessage(campaign, "ada@example.test", TOKEN)
    expect(message.html).toContain(`href="${unsubscribePageUrl(TOKEN)}"`)
    expect(message.headers).toEqual(unsubscribeHeaders(TOKEN))
  })

  test("sendNewsletterWelcome sends the headers and the footer link", async () => {
    await withStubbedFetch(() => json({ id: "synthetic-id" }), async calls => {
      const result = await sendNewsletterWelcome({ to: "ada@example.test", unsubscribeToken: TOKEN })
      expect(result.ok).toBe(true)
      expect(calls).toHaveLength(1)
      expect(calls[0].url).toContain("/emails")
      const sent = calls[0].body as Sent
      expect(sent.to).toBe("ada@example.test")
      expect(sent.headers).toEqual(unsubscribeHeaders(TOKEN))
      expect(sent.html).toContain(`href="${unsubscribePageUrl(TOKEN)}"`)
    })
  })

  test("sendCampaignEmail (the test send) sends the headers and the footer link", async () => {
    await withStubbedFetch(() => json({ id: "synthetic-id" }), async calls => {
      const result = await sendCampaignEmail({ to: "owner@example.test", draft: campaign, unsubscribeToken: TOKEN })
      expect(result.ok).toBe(true)
      const sent = calls[0].body as Sent
      expect(sent.headers).toEqual(unsubscribeHeaders(TOKEN))
      expect(sent.html).toContain(`href="${unsubscribePageUrl(TOKEN)}"`)
    })
  })
})

/** A database object with just the calls sendCampaignBatch makes. */
function fakeDb(
  claimed: { email: string; unsubscribe_token: string | null; batch_key: string }[],
  opts: { releaseFails?: boolean; progress?: unknown; sending?: number } = {},
) {
  const rpc: { name: string; args: Record<string, unknown> }[] = []
  const db = {
    from: (table: string) =>
      table === "newsletter_sends"
        ? { select: () => ({ eq: () => ({ eq: async () => ({ count: opts.sending ?? 0, error: null }) }) }) }
        : {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: "c1", subject: campaign.subject, preheader: campaign.preheader, content: campaign.content, status: "sending" },
                  error: null,
                }),
              }),
            }),
          },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpc.push({ name, args })
      if (name === "newsletter_claim_batch") return { data: claimed, error: null }
      if (name === "newsletter_finish_batch") {
        const results = args.p_results as { ok: boolean }[]
        const sent = results.filter(r => r.ok).length
        return { data: { status: "sending", sent, failed: results.length - sent, remaining: 0 }, error: null }
      }
      if (name === "newsletter_campaign_progress" && opts.progress) return { data: opts.progress, error: null }
      if (name === "newsletter_release_batch" && opts.releaseFails) return { data: null, error: { message: "synthetic" } }
      return { data: 1, error: null }
    },
  }
  return { db: db as unknown as SupabaseClient, rpc }
}

const OTHER = "cd".repeat(32)
const rows = [
  { email: "ada@example.test", unsubscribe_token: TOKEN, batch_key: "batch-1" },
  { email: "bayo@example.test", unsubscribe_token: OTHER, batch_key: "batch-1" },
]

test.describe("campaign batch sender", () => {
  test("each email carries its own headers and link, under one idempotency key per batch", async () => {
    const { db, rpc } = fakeDb(rows)
    await withStubbedFetch(() => json({ data: [{ id: "id-1" }, { id: "id-2" }], errors: [] }), async calls => {
      const result = await sendCampaignBatch(db, "c1", "")
      expect(result.ok).toBe(true)
      expect(calls).toHaveLength(1)
      expect(calls[0].url).toContain("/emails/batch")
      expect(calls[0].headers.get("Idempotency-Key")).toBe("c1:batch-1")
      const payload = calls[0].body as Sent[]
      expect(payload.map(p => p.to)).toEqual(["ada@example.test", "bayo@example.test"])
      for (const [i, token] of [TOKEN, OTHER].entries()) {
        expect(payload[i].headers).toEqual(unsubscribeHeaders(token))
        expect(payload[i].html).toContain(`href="${unsubscribePageUrl(token)}"`)
      }
    })
    const finish = rpc.find(c => c.name === "newsletter_finish_batch")
    expect((finish?.args.p_results as { ok: boolean }[]).every(r => r.ok)).toBe(true)
  })

  test("an address that unsubscribed since it was claimed is not emailed and is recorded as not sent", async () => {
    const { db, rpc } = fakeDb([rows[0], { ...rows[1], unsubscribe_token: null }])
    await withStubbedFetch(() => json({ data: [{ id: "id-1" }], errors: [] }), async calls => {
      await sendCampaignBatch(db, "c1", "")
      expect((calls[0].body as Sent[]).map(p => p.to)).toEqual(["ada@example.test"])
    })
    const results = rpc.find(c => c.name === "newsletter_finish_batch")?.args.p_results as { email: string; ok: boolean }[]
    expect(results.find(r => r.email === "bayo@example.test")?.ok).toBe(false)
  })

  test("a definite refusal (4xx) releases the batch so it is claimed again", async () => {
    const { db, rpc } = fakeDb(rows)
    await withStubbedFetch(() => json({ name: "validation_error", statusCode: 422, message: "synthetic" }, 422), async () => {
      const result = await sendCampaignBatch(db, "c1", "")
      expect(result.ok).toBe(false)
    })
    expect(rpc.find(c => c.name === "newsletter_release_batch")?.args).toEqual({ p_campaign: "c1", p_batch_key: "batch-1" })
    expect(rpc.some(c => c.name === "newsletter_finish_batch")).toBe(false)
  })

  test("no answer from Resend leaves the batch held, not released and not recorded", async () => {
    const { db, rpc } = fakeDb(rows)
    await withStubbedFetch(() => Promise.reject(new Error("synthetic timeout")), async () => {
      const result = await sendCampaignBatch(db, "c1", "")
      expect(result.ok).toBe(false)
    })
    // Nothing is released or recorded; the progress is read only to word the advice.
    expect(rpc.map(c => c.name)).toEqual(["newsletter_claim_batch", "newsletter_campaign_progress"])
  })

  test("the no answer advice depends on whether other addresses remain", () => {
    expect(ADMIN_WORDS.noAnswer(10, true)).toContain("Resume carries on with the other addresses")
    const last = ADMIN_WORDS.noAnswer(10, false)
    expect(last).not.toContain("carries on")
    expect(last).toContain("Press Resume in about 10 minutes.")
  })

  test("no answer says Resume carries on only when the held batch is the only one in flight and others remain", async () => {
    const answer = async (progress: unknown, sending: number) => {
      const { db } = fakeDb(rows, { progress, sending })
      let message = ""
      await withStubbedFetch(() => Promise.reject(new Error("synthetic timeout")), async () => {
        const result = await sendCampaignBatch(db, "c1", "")
        if (!result.ok) message = result.message
      })
      return message
    }
    const progress = { status: "sending", sent: 0, failed: 0, remaining: 5 }
    // Two held (this batch), five left to do: three can be claimed now.
    expect(await answer(progress, 2)).toBe(ADMIN_WORDS.noAnswer(STALE_SENDING_MINUTES, true))
    // Another batch is also held: the safer advice.
    expect(await answer(progress, 4)).toBe(ADMIN_WORDS.noAnswer(STALE_SENDING_MINUTES, false))
    // Nothing beyond the held batch.
    expect(await answer({ ...progress, remaining: 2 }, 2)).toBe(ADMIN_WORDS.noAnswer(STALE_SENDING_MINUTES, false))
  })

  test("a refusal whose release fails says the batch is held, not that nothing was sent", async () => {
    const { db } = fakeDb(rows, { releaseFails: true })
    await withStubbedFetch(() => json({ name: "validation_error", statusCode: 422, message: "synthetic" }, 422), async () => {
      const result = await sendCampaignBatch(db, "c1", "")
      expect(result).toMatchObject({ ok: false, message: ADMIN_WORDS.notRecorded(STALE_SENDING_MINUTES) })
    })
  })
})

test.describe("GET on the unsubscribe API", () => {
  test("redirects to the confirm page and never touches the database", async () => {
    const saved = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY }
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://synthetic.example.test"
    process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-service-key"
    try {
      await withStubbedFetch(() => json({}), async calls => {
        const res = unsubscribeGet(new Request(`http://localhost/api/newsletter/unsubscribe?t=${TOKEN}`))
        expect(res.status).toBe(303)
        expect(res.headers.get("location")).toBe(unsubscribePageUrl(TOKEN))
        const bad = unsubscribeGet(new Request("http://localhost/api/newsletter/unsubscribe?t=nope"))
        expect(bad.status).toBe(303)
        expect(bad.headers.get("location")).not.toContain("t=")
        expect(calls).toEqual([])
      })
    } finally {
      for (const [name, value] of [["NEXT_PUBLIC_SUPABASE_URL", saved.url], ["SUPABASE_SERVICE_ROLE_KEY", saved.key]] as const) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })
})
