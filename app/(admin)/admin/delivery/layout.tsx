import { requireFullAdmin } from "@/lib/admin-access"

export default async function DeliverySettingsLayout({ children }: { children: React.ReactNode }) {
  await requireFullAdmin()
  return children
}
