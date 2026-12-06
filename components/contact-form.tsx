"use client"

import { useState } from "react"
import Link from "next/link"
import { Check } from "lucide-react"
import { CONTACT_ORDER_MAX, CONTACT_PHONE_MAX, CONTACT_TOPICS } from "@/lib/contact"

export function ContactForm() {
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const fd = new FormData(e.currentTarget)
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fd.get("name"),
          email: fd.get("email"),
          phone: fd.get("phone"),
          topic: fd.get("topic"),
          orderNumber: fd.get("orderNumber"),
          message: fd.get("message"),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Could not send message.")
        return
      }
      setSent(true)
    } catch {
      setError("Could not send message. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  const fieldClass =
    "w-full border border-border bg-background px-4 py-3 text-sm font-light text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-gold"
  const labelClass = "text-[11px] font-light uppercase tracking-[0.18em] text-foreground"
  const optional = <span className="normal-case tracking-normal text-muted-foreground"> (optional)</span>

  return (
    <div>
      {sent ? (
        <div role="status" className="flex flex-col items-center justify-center border border-gold/50 bg-accent px-6 py-16 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-gold text-gold-foreground">
            <Check aria-hidden className="size-5" />
          </span>
          <h3 className="mt-5 font-serif text-2xl font-medium text-foreground">Message received</h3>
          <p className="mt-3 max-w-sm text-sm font-light leading-relaxed text-muted-foreground">
            Thank you! We&apos;ve received your message and will reply within 24 hours.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <label htmlFor="name" className={labelClass}>
                Name
              </label>
              <input id="name" name="name" type="text" required maxLength={120} autoComplete="name" placeholder="Your name" className={fieldClass} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="email" className={labelClass}>
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                placeholder="you@email.com"
                className={fieldClass}
              />
            </div>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <label htmlFor="phone" className={labelClass}>
                Phone number{optional}
              </label>
              <input
                id="phone"
                name="phone"
                type="tel"
                maxLength={CONTACT_PHONE_MAX}
                autoComplete="tel"
                placeholder="+234 800 000 0000"
                className={fieldClass}
              />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="topic" className={labelClass}>
                Topic
              </label>
              <select id="topic" name="topic" required defaultValue="" className={fieldClass}>
                <option value="" disabled>
                  Choose a topic
                </option>
                {CONTACT_TOPICS.map(topic => (
                  <option key={topic} value={topic}>
                    {topic}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="orderNumber" className={labelClass}>
              Order number{optional}
            </label>
            <input
              id="orderNumber"
              name="orderNumber"
              type="text"
              maxLength={CONTACT_ORDER_MAX}
              placeholder="If your message is about an order"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="message" className={labelClass}>
              Message
            </label>
            <textarea
              id="message"
              name="message"
              required
              maxLength={5000}
              rows={5}
              placeholder="Tell us a little more..."
              className={`${fieldClass} resize-none`}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm font-light text-destructive">{error}</p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="mt-2 inline-flex items-center justify-center border border-foreground bg-foreground px-9 py-3.5 text-xs font-medium uppercase tracking-[0.18em] text-background transition-all duration-300 hover:border-gold hover:bg-gold hover:text-gold-foreground disabled:opacity-60"
          >
            {loading ? "Sending…" : "Send message"}
          </button>
        </form>
      )}
      <p className="mt-6 text-sm font-light text-muted-foreground">
        Looking for quick answers?{" "}
        <Link href="/faq" className="font-medium text-foreground underline underline-offset-4 hover:text-gold">
          Visit our FAQs.
        </Link>
      </p>
    </div>
  )
}
