"use client"

import { createContext, useContext, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { get } from "@/lib/client"

/**
 * Polls the number of unread monitor alerts. When it grows, shows a toast and,
 * if the investigator allowed it, a browser notification. Alerts are in-app
 * only: nothing leaves this machine.
 */
export function useMonitorBadge(intervalMs = 30000) {
  const router = useRouter()
  const [unread, setUnread] = useState(0)
  const last = useRef<number | null>(null)

  useEffect(() => {
    let stop = false
    async function poll() {
      try {
        const b = await get<{ unread: number }>("/api/monitors/badge")
        if (stop) return
        if (last.current !== null && b.unread > last.current) {
          const n = b.unread - last.current
          const text = `${n} new monitor alert${n === 1 ? "" : "s"}`
          toast.info(text, { action: { label: "Open", onClick: () => router.push("/monitors") } })
          if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
            new Notification("Lumen", { body: text, tag: "lumen-monitor" })
          }
        }
        last.current = b.unread
        setUnread(b.unread)
      } catch {
        // API restarting or vault locked: try again next round.
      }
    }
    poll()
    const t = window.setInterval(poll, intervalMs)
    return () => {
      stop = true
      window.clearInterval(t)
    }
  }, [intervalMs, router])
  return unread
}

const BadgeContext = createContext(0)

/** Polls once for the whole app so the sidebar and top bar share one count. */
export function MonitorBadgeProvider({ children }: { children: React.ReactNode }) {
  const unread = useMonitorBadge()
  return <BadgeContext.Provider value={unread}>{children}</BadgeContext.Provider>
}

export const useUnreadAlerts = () => useContext(BadgeContext)
