import { requireFullAdmin } from "@/lib/admin-access"

export default async function NewsletterAdminLayout({ children }: { children: React.ReactNode }) {
  await requireFullAdmin()
  return children
}
