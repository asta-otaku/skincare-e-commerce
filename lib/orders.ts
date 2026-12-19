import type { OrderSource } from "@/lib/offline-order"

export type OrderStatus = "pending" | "processing" | "shipped" | "fulfilled" | "cancelled" | "refunded"
export type PaymentStatus = "paid" | "pending" | "failed" | "refunded"
export const PAYMENT_METHODS = ["card", "bank_transfer", "ussd", "mobile_money", "cash", "pos", "direct"] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export type OrderItem = {
  productId: string
  name: string
  image: string
  category: string
  price: number
  quantity: number
}

/** Delivery selection snapshot stored on the order (inside shipping_address JSON). */
export type DeliveryInfo = {
  /** "rider" = the owner's own Ibadan rider. "flat" is legacy (orders before Dec 2026). */
  provider: "manual" | "gig" | "rider" | "flat" | "offline" | "collect"
  /** "ibadan_flat" and "oyo_manual" are legacy zones kept for older orders. */
  zone?: "ibadan" | "gig" | "manual" | "ibadan_flat" | "oyo_manual"
  /** Manual zones: admin still needs to quote/arrange the delivery. */
  needsQuote?: boolean
  /** Why delivery is arranged after the order. */
  reason?: "oyo_outside_ibadan" | "outside_nigeria" | "gig_unavailable"
  /** gig_unavailable: the GIG option the customer had picked, if any. */
  requestedOptionId?: string
  /** Fee charged at checkout (0 when free). */
  feeNgn?: number
  /** Orders recorded by the owner (provider "offline"): a value from OFFLINE_DELIVERY_METHODS. */
  method?: string
  /** Free delivery applied (sale rules). */
  free?: boolean
  /** Ibadan rider option: "ibadan:sale" | "ibadan:standard" | "ibadan:express". */
  option?: string
  label?: string
  eta?: string
  /** Ibadan address detail. areaListed=false means "Other area in this LGA". */
  lga?: string
  area?: string
  areaListed?: boolean
  /** GIG: "home" = delivered to the customer's address; absent = terminal pickup. */
  mode?: "home"
  /** GIG: the live rate could not be fetched, so the owner's fallback price was charged. */
  fallback?: boolean
  /** GIG: the live rate when delivery was free (for the owner's reference). */
  gigRateNgn?: number
  optionId?: string
  stationId?: number
  serviceCentreId?: number
  stationName?: string
  serviceCentreName?: string
  address?: string
  /** Set after the shipment is booked with GIG (post-payment). */
  waybill?: string
  /** Set if cancelling a booked shipment produced a GIG return waybill. */
  returnWaybill?: string
  /** Arranged-after-order: the delivery fee the owner asked for, paid through a link (lib/delivery-fee.ts). */
  feeRequest?: DeliveryFeeRequest
}

export type DeliveryFeeRequest = {
  amountNgn: number
  /** Optional note shown to the customer (e.g. when it should arrive). */
  note?: string
  /** Secret in the customer's payment link. Never shown outside the admin and that link. */
  token: string
  status: "sent" | "paid"
  sentAt: string
  /** Paystack references started from the link (most recent last). */
  attempts?: string[]
  paidAt?: string
  paidReference?: string
}

export type ShippingAddress = {
  firstName: string
  lastName: string
  email?: string
  address: string
  apartment?: string
  city: string
  state: string
  zip: string
  country: string
  phone?: string
  delivery?: DeliveryInfo
}

export type Order = {
  id: string
  reference: string          // Paystack reference (placeholder)
  customer: {
    id: string
    name: string
    email: string
    initials: string
  }
  items: OrderItem[]
  shippingAddress: ShippingAddress
  /** "standard"/"express" (legacy), "manual" (Oyo), or a GIG option id like "gig:4:540". */
  shippingMethod: string
  shippingCost: number
  subtotal: number
  tax: number
  total: number
  status: OrderStatus
  paymentStatus: PaymentStatus
  paymentMethod: PaymentMethod
  /** Every promo code on the order (a private code, a rewards code), as applied at checkout. */
  promoCodes?: string[]
  notes?: string
  /** Null for checkout orders; "admin" for orders the owner recorded (ORDER_SOURCES). */
  source?: OrderSource
  /** Set when the owner recorded a payment made outside the website. */
  offlinePayment?: {
    method: string
    amountNgn: number
    reference?: string
    receivedAt?: string
    /** Written once the payment was settled; see hasTrustedOfflineRecord. */
    settledAt?: string
  }
  createdAt: string
  updatedAt: string
}

/** Mock dates are relative to now, so local mock mode always has recent and older orders. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
}

export const orders: Order[] = [
  {
    id: "ORD-8842",
    reference: "PSK-ref-aa12bb34",
    customer: { id: "u1", name: "Sophie Laurent", email: "sophie@example.com", initials: "SL" },
    items: [
      { productId: "radiance-serum", name: "Radiance Renewal Serum", image: "/product-serum.png", category: "Serums", price: 128, quantity: 1 },
      { productId: "velvet-cream", name: "Velvet Hydration Cream", image: "/product-cream.png", category: "Moisturizers", price: 94, quantity: 1 },
    ],
    shippingAddress: { firstName: "Sophie", lastName: "Laurent", address: "12 Rue de Rivoli", city: "Paris", state: "Île-de-France", zip: "75001", country: "France", phone: "+33 6 12 34 56 78" },
    shippingMethod: "express",
    shippingCost: 18,
    subtotal: 222,
    tax: 17.76,
    total: 257.76,
    status: "fulfilled",
    paymentStatus: "paid",
    paymentMethod: "card",
    createdAt: daysAgo(1),
    updatedAt: daysAgo(0.2),
  },
  {
    id: "ORD-8841",
    reference: "PSK-ref-cc56dd78",
    customer: { id: "u2", name: "Mia Chen", email: "mia.chen@example.com", initials: "MC" },
    items: [
      { productId: "gold-oil", name: "Gold Infusion Face Oil", image: "/product-oil.png", category: "Oils", price: 156, quantity: 1 },
    ],
    shippingAddress: { firstName: "Mia", lastName: "Chen", address: "88 Orchard Road", city: "Singapore", state: "Central Region", zip: "238840", country: "Singapore" },
    shippingMethod: "standard",
    shippingCost: 0,
    subtotal: 156,
    tax: 12.48,
    total: 168.48,
    status: "processing",
    paymentStatus: "paid",
    paymentMethod: "bank_transfer",
    createdAt: daysAgo(2),
    updatedAt: daysAgo(2),
  },
  {
    id: "ORD-8840",
    reference: "PSK-ref-ee90ff12",
    customer: { id: "u3", name: "Emma Williams", email: "emma.w@example.com", initials: "EW" },
    items: [
      { productId: "velvet-cream", name: "Velvet Hydration Cream", image: "/product-cream.png", category: "Moisturizers", price: 94, quantity: 2 },
    ],
    shippingAddress: { firstName: "Emma", lastName: "Williams", address: "44 Baker Street", city: "London", state: "England", zip: "W1U 7AL", country: "United Kingdom", phone: "+44 7700 900123" },
    shippingMethod: "express",
    shippingCost: 18,
    subtotal: 188,
    tax: 15.04,
    total: 221.04,
    status: "shipped",
    paymentStatus: "paid",
    paymentMethod: "card",
    notes: "Please leave with neighbour if not home.",
    createdAt: daysAgo(3),
    updatedAt: daysAgo(2.4),
  },
  {
    id: "ORD-8839",
    reference: "PSK-ref-gg34hh56",
    customer: { id: "u4", name: "Isabelle Dupont", email: "isabelle@example.com", initials: "ID" },
    items: [
      { productId: "eye-concentrate", name: "Illuminating Eye Concentrate", image: "/product-eye.png", category: "Eye Care", price: 112, quantity: 1 },
    ],
    shippingAddress: { firstName: "Isabelle", lastName: "Dupont", address: "7 Avenue Montaigne", city: "Paris", state: "Île-de-France", zip: "75008", country: "France" },
    shippingMethod: "standard",
    shippingCost: 0,
    subtotal: 112,
    tax: 8.96,
    total: 120.96,
    status: "shipped",
    paymentStatus: "paid",
    paymentMethod: "mobile_money",
    createdAt: daysAgo(5),
    updatedAt: daysAgo(4),
  },
  {
    id: "ORD-8838",
    reference: "PSK-ref-ii78jj90",
    customer: { id: "u5", name: "Olivia Park", email: "olivia.park@example.com", initials: "OP" },
    items: [
      { productId: "lavender-toner", name: "Lavender Calm Toner", image: "/product-toner.png", category: "Toners", price: 68, quantity: 1 },
    ],
    shippingAddress: { firstName: "Olivia", lastName: "Park", address: "120 Collins Street", city: "Melbourne", state: "Victoria", zip: "3000", country: "Australia" },
    shippingMethod: "standard",
    shippingCost: 0,
    subtotal: 68,
    tax: 5.44,
    total: 73.44,
    status: "processing",
    paymentStatus: "paid",
    paymentMethod: "card",
    createdAt: daysAgo(12),
    updatedAt: daysAgo(12),
  },
  {
    id: "ORD-8837",
    reference: "PSK-ref-kk12ll34",
    customer: { id: "u7", name: "Aisha Diallo", email: "aisha@example.com", initials: "AD" },
    items: [
      { productId: "radiance-serum", name: "Radiance Renewal Serum", image: "/product-serum.png", category: "Serums", price: 128, quantity: 1 },
      { productId: "gentle-cleanser", name: "Gentle Resurfacing Cleanser", image: "/product-cleanser.png", category: "Cleansers", price: 56, quantity: 1 },
    ],
    shippingAddress: { firstName: "Aisha", lastName: "Diallo", address: "15 Victoria Island", city: "Lagos", state: "Lagos State", zip: "101241", country: "Nigeria", phone: "+234 801 234 5678" },
    shippingMethod: "express",
    shippingCost: 18,
    subtotal: 184,
    tax: 14.72,
    total: 216.72,
    status: "fulfilled",
    paymentStatus: "paid",
    paymentMethod: "bank_transfer",
    createdAt: daysAgo(20),
    updatedAt: daysAgo(18),
  },
  {
    id: "ORD-8836",
    reference: "PSK-ref-mm56nn78",
    customer: { id: "u8", name: "Luna Torres", email: "luna.torres@example.com", initials: "LT" },
    items: [
      { productId: "gold-oil", name: "Gold Infusion Face Oil", image: "/product-oil.png", category: "Oils", price: 156, quantity: 1 },
      { productId: "lavender-toner", name: "Lavender Calm Toner", image: "/product-toner.png", category: "Toners", price: 68, quantity: 1 },
    ],
    shippingAddress: { firstName: "Luna", lastName: "Torres", address: "Calle Gran Vía 28", city: "Madrid", state: "Community of Madrid", zip: "28013", country: "Spain" },
    shippingMethod: "standard",
    shippingCost: 0,
    subtotal: 224,
    tax: 18,
    total: 242,
    status: "pending",
    paymentStatus: "pending",
    paymentMethod: "card",
    createdAt: daysAgo(0.5),
    updatedAt: daysAgo(0.5),
  },
  {
    id: "ORD-8835",
    reference: "PSK-ref-oo90pp12",
    customer: { id: "u10", name: "Fatima Al-Hassan", email: "fatima@example.com", initials: "FA" },
    items: [
      { productId: "radiance-serum", name: "Radiance Renewal Serum", image: "/product-serum.png", category: "Serums", price: 128, quantity: 1 },
    ],
    shippingAddress: { firstName: "Fatima", lastName: "Al-Hassan", address: "Al Olaya District", city: "Riyadh", state: "Riyadh Region", zip: "12213", country: "Saudi Arabia" },
    shippingMethod: "express",
    shippingCost: 18,
    subtotal: 128,
    tax: 10.24,
    total: 156.24,
    status: "cancelled",
    paymentStatus: "refunded",
    paymentMethod: "card",
    notes: "Customer requested cancellation before dispatch.",
    createdAt: daysAgo(35),
    updatedAt: daysAgo(34.8),
  },
]

export function getOrder(id: string) {
  return orders.find((o) => o.id === id)
}

export const ORDER_STATUS_META: Record<OrderStatus, { label: string; color: string; bg: string; border: string }> = {
  pending:    { label: "Pending",    color: "text-gray-500",   bg: "bg-gray-50",          border: "border-gray-200" },
  processing: { label: "Processing", color: "text-blue-700",          bg: "bg-blue-50",          border: "border-blue-200" },
  shipped:    { label: "Shipped",    color: "text-purple-700",        bg: "bg-purple-50",        border: "border-purple-200" },
  fulfilled:  { label: "Fulfilled",  color: "text-green-700",         bg: "bg-green-50",         border: "border-green-200" },
  cancelled:  { label: "Cancelled",  color: "text-muted-foreground",  bg: "bg-muted",            border: "border-border" },
  refunded:   { label: "Refunded",   color: "text-destructive",       bg: "bg-destructive/10",   border: "border-destructive/20" },
}

export const PAYMENT_STATUS_META: Record<PaymentStatus, { label: string; color: string }> = {
  paid:     { label: "Paid",     color: "text-green-700" },
  pending:  { label: "Pending",  color: "text-gold" },
  failed:   { label: "Failed",   color: "text-destructive" },
  refunded: { label: "Refunded", color: "text-muted-foreground" },
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card:           "Card",
  bank_transfer:  "Bank Transfer",
  ussd:           "USSD",
  mobile_money:   "Mobile Money",
  cash:           "Cash",
  pos:            "POS",
  direct:         "Paying HAYDA SKINCo. directly",
}
