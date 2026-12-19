import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { EMAIL_RE, errorResponse, jsonError, readJsonObject, stringField } from "@/lib/api-guard"

/**
 * POST { email }: unsubscribe an address for someone who asked by message (owner only).
 * Same database function as the public link, so an account's toggle is switched off too.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true })
    if (auth instanceof Response) return auth

    const email = stringField(await readJsonObject(request, 1_000), "email", 254, "Email").toLowerCase()
    if (!EMAIL_RE.test(email)) return jsonError("Valid email required.", 400)

    const { data: row, error: lookupError } = await auth.db
      .from("newsletter_subscribers")
      .select("unsubscribe_token")
      .eq("email", email)
      .maybeSingle()
    if (lookupError) {
      console.error("[admin/newsletter/unsubscribe] lookup:", lookupError.message)
      return jsonError("Could not unsubscribe this address.", 500)
    }
    if (!row) return jsonError("That address is not on the list.", 404)

    const { error } = await auth.db.rpc("newsletter_unsubscribe", { p_token: row.unsubscribe_token })
    if (error) {
      console.error("[admin/newsletter/unsubscribe]", error.message)
      return jsonError("Could not unsubscribe this address.", 500)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse("admin/newsletter/unsubscribe", err, "Could not unsubscribe this address.")
  }
}
