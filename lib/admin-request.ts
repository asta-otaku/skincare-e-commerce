/**
 * Auth for admin API routes (server only). Same rule as app/api/admin/orders/status: a signed-in,
 * non-suspended admin or sub admin, read from the profile with the service role.
 */
import { createAdminClient } from "@/lib/supabase/admin"
import { createAdminServerClient } from "@/lib/supabase/server"
import { forbiddenOrigin, isSameOriginRequest, jsonError } from "@/lib/api-guard"
import type { SupabaseClient } from "@supabase/supabase-js"

export type StoreRole = "admin" | "sub_admin"
export type AdminRequest = { role: StoreRole; userId: string; db: SupabaseClient }

/**
 * Returns the caller's role and a database client, or a ready error Response.
 * `fullAdminOnly`: sub admins get 403. `checkOrigin`: refuse cross-site requests (mutations).
 */
export async function requireStoreRole(
  request: Request,
  opts: { fullAdminOnly?: boolean; checkOrigin?: boolean } = {},
): Promise<AdminRequest | Response> {
  if (opts.checkOrigin !== false && !isSameOriginRequest(request)) return forbiddenOrigin()
  const auth = await createAdminServerClient()
  if (!auth) return jsonError("Auth not configured.", 503)
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return jsonError("Unauthorized.", 401)

  const db = (createAdminClient() ?? auth) as SupabaseClient
  const { data: profile } = await db
    .from("profiles")
    .select("role, is_suspended")
    .eq("id", user.id)
    .maybeSingle()
  const role =
    profile && !profile.is_suspended && (profile.role === "admin" || profile.role === "sub_admin")
      ? (profile.role as StoreRole)
      : null
  if (!role) return jsonError("Forbidden.", 403)
  if (opts.fullAdminOnly && role !== "admin") return jsonError("Only the store owner can do this.", 403)
  return { role, userId: user.id, db }
}
