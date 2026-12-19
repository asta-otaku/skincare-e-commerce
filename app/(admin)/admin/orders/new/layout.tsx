import { requireFullAdmin } from "@/lib/admin-access"

export default async function NewOrderLayout({ children }: { children: React.ReactNode }) {
  await requireFullAdmin()
  return children
}
