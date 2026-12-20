"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState, useSyncExternalStore } from "react"
import { useAdminAuth } from "@/components/admin-auth-provider"
import {
  LayoutDashboard,
  Truck,
  Package,
  BookOpen,
  Users,
  ShoppingBag,
  Tag,
  LogOut,
  Menu,
  X,
  ChevronRight,
  ChevronDown,
  Inbox,
  Store,
  FolderTree,
  Mail,
  FlaskConical,
  KeyRound,
} from "lucide-react"
import { cn } from "@/lib/utils"

type NavItem = {
  label: string
  href: string
  icon: typeof LayoutDashboard
  fullAdmin?: boolean
}

type NavGroup = { label: string; items: NavItem[] }

const DASHBOARD: NavItem = { label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard, fullAdmin: true }

/** The sidebar folds into these groups. */
const GROUPS: NavGroup[] = [
  {
    label: "Sales",
    items: [
      { label: "Orders", href: "/admin/orders", icon: ShoppingBag },
      { label: "Delivery", href: "/admin/delivery", icon: Truck, fullAdmin: true },
    ],
  },
  {
    label: "Catalog",
    items: [
      { label: "Products", href: "/admin/products", icon: Package },
      { label: "Categories", href: "/admin/categories", icon: FolderTree },
      { label: "Catalog Tags", href: "/admin/catalog", icon: FlaskConical },
      { label: "Brands", href: "/admin/brands", icon: Store },
    ],
  },
  {
    label: "Marketing",
    items: [
      { label: "Deals", href: "/admin/deals", icon: Tag, fullAdmin: true },
      { label: "Codes", href: "/admin/codes", icon: KeyRound, fullAdmin: true },
      { label: "Newsletter", href: "/admin/newsletter", icon: Mail, fullAdmin: true },
      { label: "Journals", href: "/admin/journals", icon: BookOpen },
    ],
  },
  {
    label: "Customers",
    items: [
      { label: "Users", href: "/admin/users", icon: Users, fullAdmin: true },
      { label: "Inbox", href: "/admin/inbox", icon: Inbox, fullAdmin: true },
    ],
  },
]

/** Which groups the person left open, kept across reloads. */
const OPEN_GROUPS_KEY = "hayda_admin_nav_open"

const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/")

// Saved open groups, read with useSyncExternalStore so the first render matches the server's.
const openGroupsListeners = new Set<() => void>()
function subscribeOpenGroups(listener: () => void) {
  openGroupsListeners.add(listener)
  return () => {
    openGroupsListeners.delete(listener)
  }
}
function readOpenGroupsRaw() {
  try {
    return localStorage.getItem(OPEN_GROUPS_KEY) ?? "{}"
  } catch {
    return "{}"
  }
}
function parseOpenGroups(raw: string): Record<string, boolean> {
  try {
    const saved = JSON.parse(raw)
    return saved && typeof saved === "object" ? saved : {}
  } catch {
    return {}
  }
}
function saveOpenGroups(next: Record<string, boolean>) {
  try {
    localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(next))
  } catch {}
  openGroupsListeners.forEach(listener => listener())
}

export function AdminSidebar() {
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)
  const { session, signOut } = useAdminAuth()
  const role = session?.role ?? "admin"
  const allowed = (item: NavItem) => !item.fullAdmin || role === "admin"
  const groups = GROUPS.map(g => ({ ...g, items: g.items.filter(allowed) })).filter(g => g.items.length > 0)
  const activeGroup = groups.find(g => g.items.some(item => isActive(pathname, item.href)))?.label

  // Folded by default, except what you opened. The group of the page you're on is open
  // unless you folded it while on that page.
  const saved = parseOpenGroups(useSyncExternalStore(subscribeOpenGroups, readOpenGroupsRaw, () => "{}"))
  const [foldedAt, setFoldedAt] = useState<string | null>(null)
  const isOpen = (label: string) => (label === activeGroup ? foldedAt !== pathname : Boolean(saved[label]))
  function toggleGroup(label: string) {
    if (label === activeGroup) setFoldedAt(isOpen(label) ? pathname : null)
    else saveOpenGroups({ ...saved, [label]: !saved[label] })
  }

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : ""
    return () => {
      document.body.style.overflow = ""
    }
  }, [mobileOpen])

  return (
    <>
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-foreground/30 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Mobile header bar — full width above content (layout is flex-col on mobile) */}
      <div className="sticky top-0 z-30 flex h-14 w-full shrink-0 items-center justify-between border-b border-border bg-background px-4 lg:hidden">
        <Link href="/admin" className="font-serif text-lg font-medium tracking-[0.2em] sm:text-xl sm:tracking-[0.25em]">
          HAYDA SKINCo.
        </Link>
        <button
          type="button"
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          onClick={() => setMobileOpen((v) => !v)}
          className="flex size-9 items-center justify-center text-foreground"
        >
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed left-0 top-0 z-50 flex h-full w-[min(16rem,85vw)] shrink-0 flex-col border-r border-border bg-sidebar transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] lg:sticky lg:top-0 lg:h-full lg:w-64 lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        {/* Logo */}
        <div className="flex h-[var(--admin-header-height)] shrink-0 items-center justify-between border-b border-border px-6">
          <div className="min-w-0">
            <Link href="/admin" className="whitespace-nowrap font-serif text-lg font-medium tracking-[0.2em]">
              HAYDA SKINCo.
            </Link>
            <p className="text-[10px] font-light uppercase tracking-[0.2em] text-muted-foreground mt-0.5">
              {role === "sub_admin" ? "Sub Admin" : "Admin"}
            </p>
          </div>
          <button
            onClick={() => setMobileOpen(false)}
            className="text-foreground/60 hover:text-foreground lg:hidden"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {allowed(DASHBOARD) && (
            <ul className="mb-3">
              <NavLink item={DASHBOARD} active={isActive(pathname, DASHBOARD.href)} onNavigate={() => setMobileOpen(false)} />
            </ul>
          )}
          <div className="space-y-1">
            {groups.map(group => {
              const open = isOpen(group.label)
              const listId = `admin-nav-${group.label.toLowerCase()}`
              return (
                <div key={group.label}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => toggleGroup(group.label)}
                    className="flex w-full items-center justify-between rounded-sm px-3 py-2 text-[10px] font-light uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {group.label}
                    <ChevronDown aria-hidden className={cn("size-3.5 transition-transform duration-200", open ? "" : "-rotate-90")} />
                  </button>
                  {open && (
                    <ul id={listId} className="mb-2 space-y-0.5">
                      {group.items.map(item => (
                        <NavLink
                          key={item.href}
                          item={item}
                          active={isActive(pathname, item.href)}
                          onNavigate={() => setMobileOpen(false)}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        </nav>

        {/* User / footer */}
        <div className="border-t border-border px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-8 items-center justify-center rounded-full bg-gold text-xs font-medium text-gold-foreground">
                {session?.name?.charAt(0).toUpperCase() ?? "A"}
              </div>
              <div>
                <p className="text-xs font-medium">{session?.name ?? "Admin"}</p>
                <p className="text-[10px] font-light text-muted-foreground truncate">{session?.email ?? ""}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="text-muted-foreground hover:text-destructive transition-colors"
              aria-label="Sign out"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}

function NavLink({ item, active, onNavigate }: { item: NavItem; active: boolean; onNavigate: () => void }) {
  return (
    <li>
      {/* prefetch off: each admin prefetch is a dynamic render with auth checks (Vercel CPU budget). */}
      <Link
        href={item.href}
        prefetch={false}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "group flex items-center justify-between rounded-sm px-3 py-2.5 text-sm transition-all duration-150",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
        )}
      >
        <div className="flex items-center gap-3">
          <item.icon
            className={cn(
              "size-4 transition-colors",
              active ? "text-gold" : "text-muted-foreground group-hover:text-foreground/70",
            )}
          />
          <span className="font-light">{item.label}</span>
        </div>
        {active && <ChevronRight className="size-3.5 text-gold" />}
      </Link>
    </li>
  )
}
