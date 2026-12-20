import type { LucideIcon } from "lucide-react"
import { DatabaseZapIcon, EyeIcon, GlobeLockIcon, MailSearchIcon, RadarIcon, ShieldCheckIcon } from "lucide-react"

export type ConnectionCategory = "Breach data" | "Infrastructure" | "People & email" | "Threat intel"

export type Provider = {
  id: string
  name: string
  category: ConnectionCategory
  description: string
  /** Tile background for the provider mark. */
  tile: string
  icon: LucideIcon
  docs: string
  keyLabel: string
}

/** OSINT sources Lumen can query once an API key is supplied. */
export const PROVIDERS: Provider[] = [
  {
    id: "hibp",
    name: "Have I Been Pwned",
    category: "Breach data",
    description: "Check emails and domains against known data breaches and paste dumps.",
    tile: "bg-[#2a6bc6]",
    icon: ShieldCheckIcon,
    docs: "https://haveibeenpwned.com/API/v3",
    keyLabel: "hibp-api-key",
  },
  {
    id: "dehashed",
    name: "DeHashed",
    category: "Breach data",
    description: "Search leaked credentials by email, username, IP, phone or name.",
    tile: "bg-[#7c3aed]",
    icon: DatabaseZapIcon,
    docs: "https://www.dehashed.com/docs",
    keyLabel: "API key",
  },
  {
    id: "intelx",
    name: "Intelligence X",
    category: "Breach data",
    description: "Archive of leaks, darknet, pastes and historical web for selectors.",
    tile: "bg-[#1f2937]",
    icon: EyeIcon,
    docs: "https://intelx.io/developers",
    keyLabel: "x-key",
  },
  {
    id: "shodan",
    name: "Shodan",
    category: "Infrastructure",
    description: "Exposed hosts, open ports, banners and services for an IP or domain.",
    tile: "bg-[#be123c]",
    icon: RadarIcon,
    docs: "https://developer.shodan.io/api",
    keyLabel: "API key",
  },
  {
    id: "hunter",
    name: "Hunter",
    category: "People & email",
    description: "Find and verify professional email addresses linked to a domain.",
    tile: "bg-[#ea580c]",
    icon: MailSearchIcon,
    docs: "https://hunter.io/api-documentation",
    keyLabel: "API key",
  },
  {
    id: "virustotal",
    name: "VirusTotal",
    category: "Threat intel",
    description: "Reputation, passive DNS and scan results for URLs, domains and files.",
    tile: "bg-[#2563eb]",
    icon: GlobeLockIcon,
    docs: "https://docs.virustotal.com/reference/overview",
    keyLabel: "x-apikey",
  },
]

export type ConnectionState = {
  /** Last four characters of the key, for display only. The key itself is never stored here. */
  hint: string
  enabled: boolean
  connectedAt: string
}

const STORAGE_KEY = "lumen.connections"

export function loadConnections(): Record<string, ConnectionState> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
  } catch {
    return {}
  }
}

export function saveConnections(state: Record<string, ConnectionState>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}
