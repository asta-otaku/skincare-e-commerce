import { requireFullAdmin } from "@/lib/admin-access"

export default async function CodesAdminLayout({ children }: { children: React.ReactNode }) {
  await requireFullAdmin()
  return children
}
