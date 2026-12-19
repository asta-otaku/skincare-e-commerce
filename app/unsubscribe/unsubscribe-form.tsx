"use client"

import { useState } from "react"
import { UNSUBSCRIBE_PAGE } from "@/lib/newsletter/words"

type State = "ask" | "working" | "done" | "bad" | { error: string }

export function UnsubscribeForm({ token, contactHref }: { token: string | null; contactHref: string | null }) {
  const [state, setState] = useState<State>(token ? "ask" : "bad")

  async function unsubscribe() {
    if (!token) return
    setState("working")
    try {
      const res = await fetch(`/api/newsletter/unsubscribe?t=${encodeURIComponent(token)}`, { method: "POST" })
      if (res.ok) return setState("done")
      if (res.status === 404) return setState("bad")
      const data = await res.json().catch(() => ({}))
      setState({ error: typeof data.error === "string" ? data.error : "Something went wrong. Please try again." })
    } catch {
      setState({ error: "Something went wrong. Please try again." })
    }
  }

  if (state === "done") {
    return (
      <p role="status" className="text-base leading-relaxed">
        {UNSUBSCRIBE_PAGE.done}
      </p>
    )
  }

  if (state === "bad") {
    const { before, link, after } = UNSUBSCRIBE_PAGE.bad
    return (
      <p role="status" className="text-base leading-relaxed">
        {before}
        {contactHref ? (
          <a href={contactHref} className="underline underline-offset-2">
            {link}
          </a>
        ) : (
          link
        )}
        {after}
      </p>
    )
  }

  return (
    <>
      <h1 className="font-serif text-2xl font-medium">{UNSUBSCRIBE_PAGE.title}</h1>
      <button
        type="button"
        onClick={unsubscribe}
        disabled={state === "working"}
        className="w-full bg-foreground px-6 py-3 text-xs font-medium uppercase tracking-[0.15em] text-background disabled:opacity-50"
      >
        {UNSUBSCRIBE_PAGE.button}
      </button>
      {typeof state === "object" && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </>
  )
}
