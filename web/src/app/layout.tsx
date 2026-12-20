import type { Metadata } from "next"
import { Geist, Geist_Mono } from "next/font/google"

import { AppSidebar } from "@/components/app-sidebar"
import { ThemeProvider } from "@/components/theme-provider"
import { UnlockScreen } from "@/components/unlock-screen"
import { MonitorBadgeProvider } from "@/components/monitor-badge"
import { SearchCommand } from "@/components/search-command"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { api, vaultStatus } from "@/lib/api"
import type { CasePage, Settings } from "@/lib/types"
import "./globals.css"

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] })
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] })

export const metadata: Metadata = {
  title: { default: "Lumen", template: "%s · Lumen" },
  description: "Lumen by Lumen Forensics: an OSINT Evidence Management System (EMS).",
}

async function loadShell() {
  try {
    const [settings, open] = await Promise.all([api<Settings>("/api/settings"), api<CasePage>("/api/cases?status=open&limit=6")])
    return { settings, open: open.items }
  } catch {
    return { settings: { investigator_name: "", organization: "", case_prefix: "LUM", version: "" }, open: [] }
  }
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const vault = await vaultStatus()
  // Protected and no session for this browser: show nothing but the unlock screen.
  const locked = !vault || !vault.authenticated
  const { settings, open } = locked ? { settings: null, open: [] } : await loadShell()
  const investigator = settings ? [settings.investigator_name, settings.organization].filter(Boolean).join(" · ") : ""
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable} antialiased`}>
      <body>
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
          <TooltipProvider delayDuration={300}>
            {locked ? (
              <UnlockScreen status={vault} />
            ) : (
            <MonitorBadgeProvider>
            <SidebarProvider>
              <AppSidebar openCases={open} investigator={investigator} version={settings?.version ?? ""} vaultProtected={vault.protected} />
              <SidebarInset>
                {/* No top bar: search and collapse live in the sidebar header; on phones this opens the sidebar. */}
                <SidebarTrigger className="fixed top-3 left-3 z-20 border bg-background/90 shadow-sm backdrop-blur md:hidden" />
                <SearchCommand />
                {/* One centred column with generous gutters, as in the reference. */}
                <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 pt-16 pb-16 md:px-10 md:pt-12">{children}</main>
              </SidebarInset>
            </SidebarProvider>
            </MonitorBadgeProvider>
            )}
          </TooltipProvider>
          <Toaster richColors position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  )
}
