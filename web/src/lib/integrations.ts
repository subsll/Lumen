import type { LucideIcon } from "lucide-react"
import { DatabaseZapIcon } from "lucide-react"

export type Provider = {
  id: string
  name: string
  category: string
  description: string
  /** Tile background for the provider mark. */
  tile: string
  icon: LucideIcon
  docs: string
  keyLabel: string
}

/** Sources Lumen can query. */
export const PROVIDERS: Provider[] = [
  {
    id: "dehashed",
    name: "DeHashed",
    category: "Breach data",
    description: "Check email addresses and domains from your evidence against known breaches.",
    tile: "bg-[#7c3aed]",
    icon: DatabaseZapIcon,
    docs: "https://dehashed.com/api",
    keyLabel: "API key",
  },
]
