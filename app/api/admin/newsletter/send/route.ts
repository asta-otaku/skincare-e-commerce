import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { errorResponse, jsonError, readJsonObject, stringField } from "@/lib/api-guard"
import { sendCampaignBatch } from "@/lib/newsletter/campaign"

/** One batch of up to 100 emails is one Resend call; this leaves plenty of room. */
export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST { campaignId, confirm? }
 * Sends the next batch for a campaign. A draft starts only when `confirm` is exactly "SEND";
 * a campaign already sending carries on (Resume). Owner only. The page calls this again after
 * each answer until `progress.remaining` is 0.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true })
    if (auth instanceof Response) return auth

    const body = await readJsonObject(request, 1_000)
    const campaignId = stringField(body, "campaignId", 36, "Email")
    if (!UUID_RE.test(campaignId)) return jsonError("Email not found.", 404)
    const confirm = typeof body.confirm === "string" ? body.confirm : ""

    const result = await sendCampaignBatch(auth.db, campaignId, confirm)
    if (!result.ok) return jsonError(result.message, result.status)
    return NextResponse.json({ ok: true, progress: result.progress, notice: result.notice })
  } catch (err) {
    return errorResponse("admin/newsletter/send", err, "Could not send this batch.")
  }
}
