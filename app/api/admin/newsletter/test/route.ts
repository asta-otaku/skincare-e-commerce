import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { errorResponse, jsonError, readJsonObject } from "@/lib/api-guard"
import { getResend } from "@/lib/email/client"
import { sendCampaignEmail } from "@/lib/email/send"
import { parseCampaignInput } from "@/lib/newsletter/campaign"

/** A well-formed token that matches nobody: the test email's link then shows the "not valid" page. */
const SAMPLE_TOKEN = "0".repeat(64)

/**
 * POST { subject, preheader, eyebrow, title, body, buttonLabel, buttonUrl, imageUrl }
 * Sends one copy to the signed-in owner's own address. Owner only; nothing is saved.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true })
    if (auth instanceof Response) return auth

    const draft = parseCampaignInput(await readJsonObject(request, 20_000))

    if (!getResend()) return jsonError("Email sending isn't set up", 503)

    const { data: profile } = await auth.db.from("profiles").select("email").eq("id", auth.userId).maybeSingle()
    const to = typeof profile?.email === "string" ? profile.email.trim() : ""
    if (!to) return jsonError("Your account has no email address", 400)

    // If the owner is on the active list, the test carries their real link; otherwise a sample one.
    const { data: subscriber } = await auth.db
      .from("newsletter_active_subscribers")
      .select("unsubscribe_token")
      .eq("email", to.toLowerCase())
      .maybeSingle()
    const token = typeof subscriber?.unsubscribe_token === "string" ? subscriber.unsubscribe_token : SAMPLE_TOKEN

    const result = await sendCampaignEmail({
      to,
      draft: { ...draft, subject: `[Test] ${draft.subject}` },
      unsubscribeToken: token,
    })
    if (!result.ok) return jsonError(result.error ?? "the email service refused it", 502)
    return NextResponse.json({ ok: true, to })
  } catch (err) {
    return errorResponse("admin/newsletter/test", err, "Could not send the test")
  }
}
