import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import {
  ArrowUpRight,
  BookOpen,
  Droplet,
  FlaskConical,
  MessagesSquare,
  ShieldCheck,
  Sparkles,
  Truck,
} from "lucide-react"
import { PageHeader } from "@/components/page-header"
import { whatsAppHref } from "@/lib/whatsapp"

export const metadata: Metadata = {
  title: "Our Story — HAYDA SKINCo.",
  description:
    "HAYDA SKINCo. makes dermatologist-tested skincare accessible in Nigeria, with honest advice, its own natural body oils and prices that fit real life.",
}

const offers = [
  {
    icon: Sparkles,
    title: "Dermatologist-tested products",
    body: "a curated selection from trusted skincare brands, chosen for safety and effectiveness.",
  },
  {
    icon: Droplet,
    title: "Our own natural body oils",
    body: "nourishing oils made from natural ingredients, created by HAYDA SKINCo.",
  },
  {
    icon: MessagesSquare,
    title: "Personal consultations",
    body: "skincare recommendations based on your skin type, concerns and budget.",
  },
  {
    icon: BookOpen,
    title: "Skincare guides and tools",
    body: "starter kits, routine templates, trackers and guides to help you understand your skin.",
  },
]

const promises = [
  {
    icon: ShieldCheck,
    title: "Authentic products",
    // PENDING client choice: "authorised distributors" vs "trusted suppliers"
    body: "We source our products from trusted suppliers and check them before they ship. If you ever have doubts about a product, contact us and we'll look into it.",
  },
  {
    icon: FlaskConical,
    title: "Dermatologist-tested brands",
    body: "We stock brands known for dermatologist-tested, clinically backed formulas.",
  },
  {
    icon: MessagesSquare,
    title: "Honest advice",
    body: "Not sure what to buy? Chat with us for recommendations based on your skin type, concern and budget.",
  },
  {
    icon: Truck,
    title: "Delivery across Nigeria",
    body: "We deliver in Ibadan and to other states. Choose your delivery option at checkout and track your order anytime.",
  },
]

const eyebrowClass = "text-xs font-light uppercase tracking-[0.3em] text-gold"
const buttonClass =
  "inline-flex min-h-12 items-center justify-center gap-2 border px-9 py-3.5 text-xs font-medium uppercase tracking-[0.18em] transition-all duration-300"

export default function AboutPage() {
  return (
    <>
      <PageHeader
        eyebrow="Our Story"
        title="Your hub for all your skin needs"
        description="HAYDA SKINCo. makes dermatologist-tested skincare accessible, with honest advice and prices that fit real life."
      />

      <section className="mx-auto grid max-w-7xl items-end gap-10 px-5 py-16 md:py-24 lg:grid-cols-12 lg:gap-16 lg:px-8">
        <figure className="lg:col-span-7">
          <div className="relative aspect-[4/5] w-full overflow-hidden sm:aspect-[5/4] lg:aspect-[4/5]">
            <Image
              src="/brand-story.png"
              alt="HAYDA SKINCo. curated skincare products"
              fill
              sizes="(max-width: 1024px) 100vw, 58vw"
              className="object-cover"
            />
            <span className="pointer-events-none absolute inset-3 border border-gold/40" />
          </div>
        </figure>
        <div className="lg:col-span-5 lg:pb-8">
          <p className={eyebrowClass}>Nigeria</p>
          <h2 className="mt-4 text-balance font-serif text-4xl font-medium leading-[1.12] text-foreground md:text-5xl">
            Skincare that is safe, simple and affordable
          </h2>
          <p className="mt-8 text-pretty text-base font-light leading-relaxed text-muted-foreground md:text-lg">
            HAYDA SKINCo. has been helping people in Nigeria look after their skin with confidence. We bridge the gap between overpriced luxury skincare and unsafe, cheap alternatives, by offering trusted products and clear guidance that make skincare simple and sustainable.
          </p>
        </div>
      </section>

      <section className="border-y border-border">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 py-16 md:grid-cols-2 md:gap-16 md:py-24 lg:px-8">
          <div>
            <h2 className={eyebrowClass}>Our mission</h2>
            <p className="mt-5 text-pretty font-serif text-2xl font-light leading-snug text-foreground md:text-3xl md:leading-snug">
              We empower people to achieve healthier skin by giving them access to trusted, dermatologist-tested products, and budget-conscious routines that fit into real life.
            </p>
          </div>
          <div>
            <h2 className={eyebrowClass}>Our vision</h2>
            <p className="mt-5 text-pretty font-serif text-2xl font-light leading-snug text-foreground md:text-3xl md:leading-snug">
              To be a trusted skincare brand that makes dermatologist-tested products accessible, while creating natural body oils that celebrate simplicity, safety and self-care.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-16 md:py-24 lg:px-8">
        <h2 className="font-serif text-3xl font-medium text-foreground md:text-4xl">What we offer</h2>
        <ul className="mt-10 grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {offers.map((offer) => (
            <li key={offer.title} className="flex flex-col bg-background p-6 md:p-8">
              <offer.icon className="size-5 text-gold" aria-hidden />
              <h3 className="mt-5 font-serif text-xl font-medium text-foreground">{offer.title}</h3>
              {/* Copy is kept as written (a lowercase continuation); shown with a capital first letter. */}
              <p className="mt-3 text-pretty text-sm font-light leading-relaxed text-muted-foreground first-letter:uppercase">
                {offer.body}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="bg-secondary">
        <div className="mx-auto max-w-7xl px-5 py-16 md:py-24 lg:px-8">
          <div className="max-w-xl">
            <p className={eyebrowClass}>What we stand for</p>
            <h2 className="mt-4 font-serif text-3xl font-medium text-foreground md:text-4xl">Our promise</h2>
          </div>
          <div className="mt-12 divide-y divide-border border-y border-border">
            {promises.map((promise) => (
              <article key={promise.title} className="grid gap-4 py-8 md:grid-cols-12 md:items-start md:gap-8 md:py-10">
                <div className="flex items-center gap-3 md:col-span-4">
                  <promise.icon className="size-5 shrink-0 text-gold" aria-hidden />
                  <h3 className="font-serif text-2xl font-medium text-foreground">{promise.title}</h3>
                </div>
                <p className="text-pretty text-sm font-light leading-relaxed text-muted-foreground md:col-span-7 md:col-start-6 md:text-base">
                  {promise.body}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-5 py-24 text-center lg:px-8">
        <h2 className="text-balance font-serif text-3xl font-medium leading-tight text-foreground md:text-4xl">
          Not sure where to start?
        </h2>
        <p className="mx-auto mt-5 max-w-lg text-pretty text-sm font-light leading-relaxed text-muted-foreground md:text-base">
          Chat with us for a personal recommendation based on your skin type, concern and budget.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <a
            href={whatsAppHref()}
            target="_blank"
            rel="noopener noreferrer"
            className={`${buttonClass} border-foreground bg-foreground text-background hover:border-gold hover:bg-gold hover:text-gold-foreground`}
          >
            Chat on WhatsApp <ArrowUpRight aria-hidden className="size-3.5" />
          </a>
          <Link
            href="/shop"
            className={`${buttonClass} border-foreground text-foreground hover:border-gold hover:bg-gold hover:text-gold-foreground`}
          >
            Shop Now
          </Link>
        </div>
      </section>
    </>
  )
}
