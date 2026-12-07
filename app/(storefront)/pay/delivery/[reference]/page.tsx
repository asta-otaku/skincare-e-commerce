import type { Metadata } from "next"
import Link from "next/link"
import { after } from "next/server"
import { Check, Truck, XCircle } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { createAdminClient } from "@/lib/supabase/admin"
import { allowMockCheckout } from "@/lib/paystack"
import {
  confirmDeliveryFeePayment,
  feePayable,
  feeRequestOf,
  feeTokenMatches,
  isFeePaymentReference,
  loadFeeOrder,
} from "@/lib/delivery-fee"
import { sendDeliveryFeePaidNotify } from "@/lib/email/send"

/** A private payment link: never indexed, and the token never leaks in a Referer header. */
export const metadata: Metadata = {
  title: "Delivery fee",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

const ERRORS: Record<string, string> = {
  invalid: "This payment link isn’t valid. Please use the link in your email.",
  closed: "This delivery fee can no longer be paid online. Please contact us.",
  retry: "Something changed while we were starting your payment. Please try again.",
  unavailable: "Online payment is unavailable right now. Please try again shortly, or contact us.",
}

function naira(n: number) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", minimumFractionDigits: 0 }).format(n)
}

function Shell({ tone, eyebrow, title, children }: {
  tone: "ok" | "fail" | "pay"
  eyebrow?: string
  title: string
  children: React.ReactNode
}) {
  const Icon = tone === "ok" ? Check : tone === "fail" ? XCircle : Truck
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 px-5 py-16 text-center">
      <span className={tone === "fail"
        ? "mb-2 flex size-16 items-center justify-center rounded-full bg-destructive/10 text-destructive"
        : "mb-2 flex size-16 items-center justify-center rounded-full bg-secondary text-navy"}>
        <Icon aria-hidden className="size-8" />
      </span>
      {eyebrow && <p className="text-xs font-medium uppercase tracking-[0.18em] text-rose">{eyebrow}</p>}
      <h1 className="font-serif text-3xl text-navy-deep sm:text-4xl">{title}</h1>
      {children}
    </div>
  )
}

export default async function DeliveryFeePage({
  params,
  searchParams,
}: {
  params: Promise<{ reference: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { reference } = await params
  const sp = await searchParams
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "")
  const token = one("t")
  // Paystack appends `reference` and `trxref` when it sends the customer back.
  const paymentRef = one("reference") || one("trxref")

  const db = createAdminClient()
  let order = db ? await loadFeeOrder(db, reference) : null
  let fr = feeRequestOf(order)
  if (!db || !order || !fr || !feeTokenMatches(fr.token, token)) {
    return (
      <Shell tone="fail" title="Link not valid">
        <p role="alert" className="max-w-md text-muted-foreground">{ERRORS.invalid}</p>
        <Link href="/contact" className={buttonVariants({ variant: "outline" })}>Contact us</Link>
      </Shell>
    )
  }

  let paymentProblem = ""
  if (paymentRef && fr.status !== "paid" && isFeePaymentReference(paymentRef)) {
    const mock = one("mock") === "1" && allowMockCheckout()
    const result = await confirmDeliveryFeePayment(db, paymentRef, { mock }).catch(err => {
      console.error("[pay/delivery] confirm:", err instanceof Error ? err.message : err)
      return { ok: false as const, reason: "We couldn’t confirm your payment yet. Please refresh this page in a minute." }
    })
    if (result.ok) {
      if (!result.already) {
        after(() => sendDeliveryFeePaidNotify({ reference, amountNgn: result.amountNgn, paymentReference: paymentRef }))
      }
      order = await loadFeeOrder(db, reference)
      fr = feeRequestOf(order) ?? fr
    } else {
      paymentProblem = result.reason
    }
  }

  if (fr.status === "paid") {
    return (
      <Shell tone="ok" eyebrow="Delivery fee paid" title="Thank you">
        <p className="max-w-md text-muted-foreground">
          We’ve received the {naira(fr.amountNgn)} delivery fee for order{" "}
          <span className="font-mono font-medium text-foreground">{reference}</span>. We’ll send your order and let you know
          when it’s on its way.
        </p>
        <Link href="/shop" className={buttonVariants({ variant: "outline" })}>Continue shopping</Link>
      </Shell>
    )
  }

  if (!order || !feePayable(order, fr)) {
    return (
      <Shell tone="fail" title="Payment closed">
        <p role="alert" className="max-w-md text-muted-foreground">{ERRORS.closed}</p>
        <Link href="/contact" className={buttonVariants({ variant: "outline" })}>Contact us</Link>
      </Shell>
    )
  }

  const problem = paymentProblem || ERRORS[one("error")] || ""
  return (
    <Shell tone="pay" eyebrow="Delivery fee" title={`Pay ${naira(fr.amountNgn)}`}>
      <p className="max-w-md text-muted-foreground">
        For delivery of order <span className="font-mono font-medium text-foreground">{reference}</span>. We’ll send your
        order as soon as it’s paid.
      </p>
      {fr.note && <p className="max-w-md text-sm text-foreground">{fr.note}</p>}
      {problem && <p role="alert" className="max-w-md text-sm text-destructive">{problem}</p>}
      <form method="post" action="/api/delivery-fee/pay" className="mt-2">
        <input type="hidden" name="reference" value={reference} />
        <input type="hidden" name="t" value={token} />
        <button type="submit" className={buttonVariants({ size: "lg" })}>
          Pay {naira(fr.amountNgn)} with Paystack
        </button>
      </form>
      <p className="max-w-md text-xs text-muted-foreground">
        Questions about this fee? <Link href="/contact" className="underline underline-offset-4">Contact us</Link>.
      </p>
    </Shell>
  )
}
