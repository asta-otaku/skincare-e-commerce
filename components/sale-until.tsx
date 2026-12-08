"use client"

import { useSyncExternalStore, type ReactNode } from "react"
import { watDate } from "@/lib/delivery/settings"

const subscribe = () => () => {}

/**
 * Hides sale wording once its last day (WAT) has passed, even on a page that was prerendered
 * while the sale was on. The server render always shows it; the browser checks the date.
 */
export function SaleUntil({ endsOn, children }: { endsOn: string; children: ReactNode }) {
  const over = useSyncExternalStore(
    subscribe,
    () => endsOn !== "" && watDate(new Date()) > endsOn,
    () => false,
  )
  return over ? null : children
}
