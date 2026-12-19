import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { errorResponse, jsonError, readJsonObject, stringField } from "@/lib/api-guard"
import { parseCampaignInput } from "@/lib/newsletter/campaign"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** POST { id?, subject, preheader, eyebrow, title, body, buttonLabel, buttonUrl, imageUrl }: save a draft (owner only). */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true })
    if (auth instanceof Response) return auth

    const body = await readJsonObject(request, 20_000)
    const id = stringField(body, "id", 36, "Id")
    if (id && !UUID_RE.test(id)) return jsonError("Email not found.", 404)
    const draft = parseCampaignInput(body)
    const row = { subject: draft.subject, preheader: draft.preheader, content: draft.content }

    if (id) {
      // Only a draft can be edited: a sent or sending email stays as it went out.
      const { data, error } = await auth.db
        .from("newsletter_campaigns")
        .update(row)
        .eq("id", id)
        .eq("status", "draft")
        .select("id")
        .maybeSingle()
      if (error) {
        console.error("[admin/newsletter/draft] update:", error.message)
        return jsonError("Could not save the draft.", 500)
      }
      if (!data) return jsonError("This email has already been sent, so it can't be changed.", 409)
      return NextResponse.json({ ok: true, id: data.id })
    }

    const { data, error } = await auth.db
      .from("newsletter_campaigns")
      .insert({ ...row, created_by: auth.userId })
      .select("id")
      .single()
    if (error) {
      console.error("[admin/newsletter/draft] insert:", error.message)
      return jsonError("Could not save the draft.", 500)
    }
    return NextResponse.json({ ok: true, id: data.id })
  } catch (err) {
    return errorResponse("admin/newsletter/draft", err, "Could not save the draft.")
  }
}
