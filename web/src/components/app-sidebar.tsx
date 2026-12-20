"use client"

import { useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  ChevronDownIcon,
  FolderIcon,
  HouseIcon,
  LayersIcon,
  LinkIcon,
  ListFilterIcon,
  LockIcon,
  PanelLeftIcon,
  PlugIcon,
  RadarIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react"
import { toast } from "sonner"

import { LumenMark } from "@/components/logo"
import { useUnreadAlerts } from "@/components/monitor-badge"
import { openSearch } from "@/components/search-command"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { send } from "@/lib/client"
import type { Case } from "@/lib/types"
import { STATUS_STYLE } from "@/lib/format"
import { cn } from "@/lib/utils"

export const NAV = [
  { href: "/", label: "Home", icon: HouseIcon },
  { href: "/cases", label: "Cases", icon: FolderIcon },
  { href: "/evidence", label: "Evidence", icon: LayersIcon },
  { href: "/monitors", label: "Monitors", icon: RadarIcon },
  { href: "/connections", label: "Connections", icon: PlugIcon },
  { href: "/custody", label: "Chain of Custody", icon: LinkIcon },
]

// Roomier rows than the shadcn default, with lighter icons, as in the reference.
const ROW = "h-9 gap-3 px-2.5 text-[0.9rem] text-sidebar-foreground/85 [&_svg]:size-[18px] [&_svg]:stroke-[1.6] data-active:text-sidebar-foreground"

export function AppSidebar({
  openCases,
  investigator,
  version,
  vaultProtected = false,
}: {
  openCases: Case[]
  investigator: string
  version: string
  /** A security key is registered, so the vault can be locked. */
  vaultProtected?: boolean
}) {
  const pathname = usePathname()
  const unread = useUnreadAlerts()
  const { toggleSidebar } = useSidebar()
  const [recentOpen, setRecentOpen] = useState(true)
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href))
  const initials = investigator
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("")

  return (
    <Sidebar collapsible="icon">
      {/* Same 56px height as the top bar so the two read as one line. */}
      <SidebarHeader className="h-14 flex-row items-center gap-1 px-3 py-0 group-data-[collapsible=icon]:h-auto group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-2 group-data-[collapsible=icon]:pt-4">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2 rounded-md group-data-[collapsible=icon]:justify-center">
          <LumenMark className="size-6 shrink-0 text-brand" />
          <span className="truncate text-[0.95rem] font-medium group-data-[collapsible=icon]:hidden">Lumen</span>
        </Link>
        <div className="flex items-center group-data-[collapsible=icon]:flex-col">
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground group-data-[collapsible=icon]:hidden" onClick={openSearch} aria-label="Search (⌘K)" title="Search (⌘K)">
            <SearchIcon className="size-[18px]" />
          </Button>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={toggleSidebar} aria-label="Toggle sidebar" title="Toggle sidebar (⌘B)">
            <PanelLeftIcon className="size-[18px]" />
          </Button>
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0 px-1 pt-4">
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              {NAV.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton asChild isActive={isActive(item.href)} tooltip={item.label} className={ROW}>
                    <Link href={item.href}>
                      <item.icon />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                  {item.href === "/monitors" && unread > 0 && (
                    <SidebarMenuBadge className="top-2">
                      <span className="rounded-full bg-brand px-1.5 text-[11px] leading-4 font-semibold text-black">{unread}</span>
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {openCases.length > 0 && (
          <SidebarGroup className="pt-4 group-data-[collapsible=icon]:hidden">
            <div className="flex h-8 items-center justify-between pr-1 pl-2.5">
              <button
                type="button"
                onClick={() => setRecentOpen((o) => !o)}
                className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                aria-expanded={recentOpen}
              >
                Open cases
                <ChevronDownIcon className={cn("size-4 transition-transform", !recentOpen && "-rotate-90")} />
              </button>
              <Button variant="ghost" size="icon-xs" className="text-muted-foreground" asChild title="All cases">
                <Link href="/cases">
                  <ListFilterIcon />
                </Link>
              </Button>
            </div>
            {recentOpen && (
              <SidebarGroupContent className="pt-1">
                <SidebarMenu className="gap-1">
                  {openCases.map((c) => (
                    <SidebarMenuItem key={c.id}>
                      <SidebarMenuButton asChild isActive={pathname === `/cases/${c.id}`} className={cn(ROW, "pr-8")}>
                        <Link href={`/cases/${c.id}`}>
                          <span className="flex size-[18px] shrink-0 items-center justify-center">
                            <span className={cn("size-2 rounded-full border", STATUS_STYLE[c.status])} />
                          </span>
                          <span className="truncate">{c.title}</span>
                        </Link>
                      </SidebarMenuButton>
                      <SidebarMenuBadge className="top-2 text-muted-foreground">{c.evidence_count}</SidebarMenuBadge>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            )}
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="gap-1 px-3 pb-4">
        <SidebarMenu className="gap-1">
          <SidebarMenuItem>
            <ThemeToggle className={ROW} />
          </SidebarMenuItem>
          {vaultProtected && (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Lock vault"
                className={ROW}
                onClick={async () => {
                  try {
                    await send("POST", "/api/vault/lock")
                    // Full reload so the root layout swaps the app for the unlock screen.
                    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                    window.location.assign("/")
                  } catch (e) {
                    toast.error((e as Error).message)
                  }
                }}
              >
                <LockIcon />
                <span>Lock vault</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={isActive("/settings")} tooltip="Settings" className={ROW}>
              <Link href="/settings">
                <SettingsIcon />
                <span>Settings</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip={investigator || "Investigator"} className={ROW}>
              <Link href="/settings" title={`Lumen ${version}`}>
                <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-brand/20 text-[9px] font-semibold text-brand">
                  {initials || "?"}
                </span>
                <span className="truncate">{investigator || "Investigator not set"}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
