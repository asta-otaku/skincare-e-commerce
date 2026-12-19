"use client"

import { useCart } from "@/components/cart-provider"
import { Money } from "@/components/ui/price"
import { cn } from "@/lib/utils"

/**
 * Tells the shopper which cart prices moved since they added the items, so the total they
 * pay at Paystack matches what they saw. Shown in the cart drawer and on checkout.
 */
export function CartPriceNotice({ className }: { className?: string }) {
  const { priceChanges, dismissPriceChanges } = useCart()
  if (!priceChanges.length) return null

  const one = priceChanges.length === 1
  return (
    <div
      role="status"
      data-testid="cart-price-notice"
      className={cn("border border-navy/25 bg-secondary px-3 py-2.5 text-sm text-foreground", className)}
    >
      <p className="font-medium text-navy-deep">
        {one ? "A price has changed" : "Some prices have changed"} since you added{" "}
        {one ? "this item" : "these items"}.
      </p>
      <ul className="mt-1.5 space-y-1">
        {priceChanges.map(c => (
          <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0">{c.name}</span>
            <span className="whitespace-nowrap">
              <span className="sr-only">was </span>
              <s className="text-muted-foreground"><Money amount={c.before} /></s>
              <span aria-hidden> → </span>
              <span className="sr-only">, now </span>
              <Money amount={c.after} className="font-medium" /> each
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-muted-foreground">Your total uses the current {one ? "price" : "prices"}.</p>
      <button
        type="button"
        onClick={dismissPriceChanges}
        className="mt-2 text-xs font-medium uppercase tracking-[0.14em] text-navy underline underline-offset-4"
      >
        Got it
      </button>
    </div>
  )
}
