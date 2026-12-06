import { createAdminClient } from "@/lib/supabase/admin"
import { sendOrderConfirmation } from "@/lib/email/send"
import { rowToOrder } from "@/lib/supabase/orders"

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
    if (d?.provider === "gig") {
      deliveryLine = `Your parcel will be sent to the ${d.serviceCentreName ?? "GIG"} terminal for pickup. We’ll share your waybill once it’s booked.`
    } else if (d?.provider === "flat") {
      deliveryLine = "Your order will be delivered within Ibadan."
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
