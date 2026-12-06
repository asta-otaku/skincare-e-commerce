"use client"

import { useEffect, useRef, type ReactNode } from "react"
import { usePrefersReducedMotion } from "@/components/motion/use-prefers-reduced-motion"

/** Time between automatic steps. */
const STEP_MS = 4000
/** After the visitor touches, drags, scrolls or leaves the row, wait this long before moving it again. */
const IDLE_MS = 6000

/**
 * The home ritual list (an <ol> of server-rendered cards). Where the row is a horizontal scroller
 * (phones), it moves on by one card every few seconds and loops back to the start. It holds while
 * the visitor touches, drags, scrolls, hovers or focuses it, and starts again after a short idle;
 * it stops off-screen and in a hidden tab, and never runs under reduced motion. Where every card
 * already shows (the desktop grid), there is nothing to scroll and it stays still. Without JS it
 * is the plain swipe row.
 */
export function RitualAutoplayRow({
  className,
  label,
  children,
}: {
  className?: string
  label: string
  children: ReactNode
}) {
  const ref = useRef<HTMLOListElement>(null)
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    const row = ref.current
    if (!row || reducedMotion) return

    let hovering = false
    let focused = false
    let touching = false
    let lastInteraction = 0
    let onScreen = false
    let timer: number | undefined

    const scrollable = () => row.scrollWidth - row.clientWidth > 2
    const held = () =>
      hovering || focused || touching || Date.now() - lastInteraction < IDLE_MS

    const advance = () => {
      if (held() || !scrollable()) return
      const cards = Array.from(row.children) as HTMLElement[]
      if (cards.length < 2) return
      const padding = parseFloat(getComputedStyle(row).scrollPaddingLeft) || 0
      const max = row.scrollWidth - row.clientWidth
      // The card currently snapped to the start (cards are positioned relative to the row).
      let current = 0
      let best = Infinity
      cards.forEach((card, i) => {
        const d = Math.abs(card.offsetLeft - padding - row.scrollLeft)
        if (d < best) {
          best = d
          current = i
        }
      })
      const atEnd = row.scrollLeft >= max - 2 || current >= cards.length - 1
      const target = atEnd ? 0 : Math.min(cards[current + 1].offsetLeft - padding, max)
      row.scrollTo({ left: target, behavior: "smooth" })
    }

    const sync = () => {
      const run = onScreen && document.visibilityState === "visible" && scrollable()
      if (run && timer === undefined) timer = window.setInterval(advance, STEP_MS)
      if (!run && timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }

    const touched = () => {
      lastInteraction = Date.now()
    }
    const onPointerDown = () => {
      touching = true
      touched()
    }
    const onPointerUp = () => {
      touching = false
      touched()
    }
    const onPointerEnter = (e: PointerEvent) => {
      if (e.pointerType === "mouse") hovering = true
    }
    const onPointerLeave = () => {
      hovering = false
      touching = false
      touched()
    }
    const onFocusIn = () => {
      focused = true
    }
    const onFocusOut = (e: FocusEvent) => {
      if (!row.contains(e.relatedTarget as Node | null)) {
        focused = false
        touched()
      }
    }

    const listeners: [string, EventListener][] = [
      ["pointerdown", onPointerDown],
      ["pointerup", onPointerUp],
      ["pointercancel", onPointerUp],
      ["pointerenter", onPointerEnter as EventListener],
      ["pointerleave", onPointerLeave],
      ["touchstart", onPointerDown],
      ["touchend", onPointerUp],
      ["touchcancel", onPointerUp],
      ["wheel", touched],
      ["keydown", touched],
      ["focusin", onFocusIn],
      ["focusout", onFocusOut as EventListener],
    ]
    for (const [type, fn] of listeners) row.addEventListener(type, fn, { passive: true })

    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              onScreen = entry.isIntersecting
              sync()
            },
            { threshold: 0.4 },
          )
    io?.observe(row)
    if (!io) onScreen = true

    // The row only scrolls below the md breakpoint; re-check when the layout changes.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync)
    ro?.observe(row)
    document.addEventListener("visibilitychange", sync)
    sync()

    return () => {
      for (const [type, fn] of listeners) row.removeEventListener(type, fn)
      io?.disconnect()
      ro?.disconnect()
      document.removeEventListener("visibilitychange", sync)
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [reducedMotion])

  return (
    <ol ref={ref} className={className} aria-label={label}>
      {children}
    </ol>
  )
}
