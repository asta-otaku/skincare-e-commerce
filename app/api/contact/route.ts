import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { sendContactNotify } from "@/lib/email/send"
import { clientIp, rateLimit, rateLimitResponse } from "@/lib/rate-limit"
import { EMAIL_RE, errorResponse, jsonError, readJsonObject, stringField } from "@/lib/api-guard"
import { SITE_HOLDING, holdingResponse } from "@/lib/holding"
import {
  CONTACT_ORDER_MAX,
  CONTACT_PHONE_MAX,
  contactStoredMessage,
  isContactTopic,
} from "@/lib/contact"

/** Phone numbers: digits with the usual separators, nothing else. */
const PHONE_RE = /^\+?[\d\s().-]{6,}$/

/** One line of text: inner runs of whitespace (newlines included) become a single space. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ")
}

export async function POST(request: Request) {
  // Holding page until launch: no orders or form posts from stale tabs (lib/holding.ts).
  if (SITE_HOLDING) return holdingResponse()
  try {
    const ip = clientIp(request)
    const limited = await rateLimit(`contact:${ip}`, 5, 60_000)
    if (!limited.ok) return rateLimitResponse(limited.retryAfterSec)

    const body = await readJsonObject(request, 16_000)
    const name = stringField(body, "name", 120, "Name")
    const email = stringField(body, "email", 254, "Email").toLowerCase()
    const phone = oneLine(stringField(body, "phone", CONTACT_PHONE_MAX, "Phone number"))
    const topic = stringField(body, "topic", 40, "Topic")
    const orderNumber = oneLine(stringField(body, "orderNumber", CONTACT_ORDER_MAX, "Order number"))
    const message = stringField(body, "message", 5_000, "Message")

    if (!name || !EMAIL_RE.test(email) || !message) {
      return jsonError("Name, email, and message are required.", 400)
    }
    if (!isContactTopic(topic)) {
      return jsonError("Please choose a topic.", 400)
    }
    if (phone && !PHONE_RE.test(phone)) {
      return jsonError("Please enter a valid phone number, or leave it blank.", 400)
    }

    const db = createAdminClient() ?? (await createClient())
    if (!db) {
      return jsonError("Messages are temporarily unavailable.", 503)
    }

    // contact_submissions has no phone or order columns: the topic goes in `subject`, and the
    // optional fields are folded into `message` as labelled lines (lib/contact.ts).
    const { error } = await db.from("contact_submissions").insert({
      name,
      email,
      subject: topic,
      message: contactStoredMessage({ phone, orderNumber, message }),
    })

    if (error) {
      console.error("[contact]", error.message)
      return jsonError("Could not send your message. Please try again.", 500)
    }

    await sendContactNotify({ name, email, phone, topic, orderNumber, message })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse("contact", err, "Send failed.")
  }
}
