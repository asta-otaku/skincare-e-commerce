import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { createAdminServerClient } from "@/lib/supabase/server"
import { trackShipment, latestTrackingStatus } from "@/lib/gig/tracking"
import { isGigConfigured, GigApiError } from "@/lib/gig/client"
import { jsonError, errorResponse } from "@/lib/api-guard"

async function isStoreUser(
  userClient: NonNullable<Awaited<ReturnType<typeof createAdminServerClient>>>,
  userId: string,
): Promise<boolean> {
  const db = createAdminClient() ?? userClient
  const { data: profile } = await db
    .from("profiles")
    .select("role, is_suspended")
    .eq("id", userId)
    .maybeSingle()
  if (!profile || profile.is_suspended) return false
  return profile.role === "admin" || profile.role === "sub_admin"
}

/** Admin: live GIG tracking for a waybill. GET /api/admin/gig/track?waybill=... */
export async function GET(request: Request) {
  try {
    const adminAuth = await createAdminServerClient()
    if (!adminAuth) return jsonError("Auth not configured.", 503)
    const { data: { user } } = await adminAuth.auth.getUser()
    if (!user) return jsonError("Unauthorized.", 401)
    if (!(await isStoreUser(adminAuth, user.id))) return jsonError("Forbidden.", 403)

    if (!isGigConfigured()) return jsonError("GIG is not configured.", 503)

    const waybill = new URL(request.url).searchParams.get("waybill")?.trim()
    if (!waybill) return jsonError("Missing waybill.", 400)

    let result
    try {
      result = await trackShipment(waybill)
    } catch (err) {
      const msg = err instanceof GigApiError ? err.message : "Tracking failed"
      return jsonError(`GIG tracking failed: ${msg}`, 502)
    }

    const latest = latestTrackingStatus(result)
    return NextResponse.json({
      waybill,
      found: Boolean(result),
      latest,
      events: result?.MobileShipmentTrackings ?? [],
    })
  } catch (err) {
    return errorResponse("admin/gig/track", err, "Tracking failed.")
  }
}
