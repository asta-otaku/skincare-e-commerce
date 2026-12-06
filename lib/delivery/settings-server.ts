// Server only: uses the service-role client.
import { createAdminClient } from "@/lib/supabase/admin"
import {
  DEFAULT_DELIVERY_SETTINGS,
  normaliseDeliverySettings,
  type DeliverySettings,
} from "./settings"

export const DELIVERY_SETTINGS_KEY = "delivery"

/** Short in-process cache: admin edits show within this window, checkout stays fast. */
const TTL_MS = 30_000
let cached: { at: number; value: DeliverySettings } | null = null

/**
 * The owner's delivery settings (Admin → Delivery). Falls back to the code defaults when
 * Supabase isn't configured, the store_settings table doesn't exist yet (migration 034
 * not applied) or the row is missing, so checkout never breaks on settings.
 */
export async function getDeliverySettings(): Promise<DeliverySettings> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value
  const db = createAdminClient()
  if (!db) return DEFAULT_DELIVERY_SETTINGS

  const { data, error } = await db
    .from("store_settings")
    .select("value")
    .eq("key", DELIVERY_SETTINGS_KEY)
    .maybeSingle<{ value: unknown }>()

  if (error) console.error("[delivery-settings] read:", error.message)
  const value = data ? normaliseDeliverySettings(data.value) : DEFAULT_DELIVERY_SETTINGS
  cached = { at: Date.now(), value }
  return value
}
