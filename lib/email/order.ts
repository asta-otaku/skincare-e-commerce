import { createAdminClient } from "@/lib/supabase/admin"
import { sendOrderConfirmation } from "@/lib/email/send"
import { rowToOrder } from "@/lib/supabase/orders"
import { DELIVERY_TIMES } from "@/lib/delivery/settings"
import { OFFLINE_DELIVERY_PROVIDER, OFFLINE_ORDER_MESSAGES } from "@/lib/offline-order"
import { COLLECT_DELIVERY, PRIVATE_CODE_MESSAGES } from "@/lib/private-codes"

/** Send confirmation only when payment was newly completed (not "Already paid"). */
export async function sendOrderConfirmationIfNew(
  reference: string,
  fulfillMessage?: string,
): Promise<void> {
  if (fulfillMessage === "Already paid") return

  try {
    const db = createAdminClient()
    if (!db) return

    const { data, error } = await db
      .from("orders")
      .select("*")
      .eq("reference", reference)
      .maybeSingle()

    if (error || !data) {
      console.error("[email] order lookup:", error?.message)
      return
    }

    const order = rowToOrder(data)
    const to = order.customer.email
    if (!to) {
      console.warn("[email] order has no email:", reference)
      return
    }

    // Delivery line depends on the zone; manual zones use the default "we'll be in touch" line.
    const d = order.shippingAddress.delivery
    let deliveryLine: string | undefined
    if (d?.provider === "gig" && d.mode === "home") {
      deliveryLine = `GIG Logistics will deliver your order to your address (${DELIVERY_TIMES.otherStates}). We’ll share your waybill once it’s booked.`
    } else if (d?.provider === "gig" && d.fallback) {
      deliveryLine = `Your order will be sent with GIG Logistics (${DELIVERY_TIMES.otherStates}). We’ll confirm your nearest GIG terminal and share your waybill once it’s booked.`
    } else if (d?.provider === "gig") {
      deliveryLine = `Your parcel will be sent to the ${d.serviceCentreName ?? "GIG"} terminal for pickup (${DELIVERY_TIMES.otherStates}). We’ll share your waybill once it’s booked.`
    } else if (d?.provider === "rider") {
      deliveryLine =
        d.option === "ibadan:express"
          ? `Express delivery within Ibadan: ${DELIVERY_TIMES.express.toLowerCase()}.`
          : d.option === "ibadan:standard"
            ? `Standard delivery within Ibadan: ${DELIVERY_TIMES.standard}.`
            : "Your order will be delivered within Ibadan. We’ll share the dispatch details with you."
    } else if (d?.provider === "manual" && d.free) {
      deliveryLine = "Your order qualifies for free delivery. Our team will be in touch to arrange it."
    } else if (d?.provider === "flat") {
      deliveryLine = "Your order will be delivered within Ibadan."
    } else if (d?.provider === COLLECT_DELIVERY.provider) {
      deliveryLine = PRIVATE_CODE_MESSAGES.emailCollect
    } else if (d?.provider === OFFLINE_DELIVERY_PROVIDER) {
      deliveryLine =
        d.method === "pickup" ? OFFLINE_ORDER_MESSAGES.emailCollected : OFFLINE_ORDER_MESSAGES.emailArranged
    }

    await sendOrderConfirmation({
      to,
      name: order.customer.name,
      reference: order.reference,
      items: order.items.map(i => ({
        name: i.name,
        quantity: i.quantity,
        price: i.price,
        image: i.image,
      })),
      total: order.total,
      shippingMethod: order.shippingMethod,
      deliveryLine,
    })
  } catch (err) {
    console.error("[email] order confirmation:", err)
  }
}
