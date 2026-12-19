import { NextResponse } from "next/server"
import { requireStoreRole } from "@/lib/admin-request"
import { errorResponse, jsonError } from "@/lib/api-guard"
import { countActiveSubscribers, getProgress } from "@/lib/newsletter/campaign"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** GET ?id=<campaign id>: where a send stands, and how many active subscribers there are now. Owner only. */
export async function GET(request: Request) {
  try {
    const auth = await requireStoreRole(request, { fullAdminOnly: true, checkOrigin: false })
    if (auth instanceof Response) return auth

    const id = new URL(request.url).searchParams.get("id") ?? ""
    if (!UUID_RE.test(id)) return jsonError("Email not found.", 404)

    const [progress, active] = await Promise.all([getProgress(auth.db, id), countActiveSubscribers(auth.db)])
    if (!progress) return jsonError("Email not found.", 404)
    return NextResponse.json({ ok: true, progress, active })
  } catch (err) {
    return errorResponse("admin/newsletter/progress", err, "Could not read the progress.")
  }
}
