import type { Metadata } from "next"

import { ConnectionsGrid } from "@/components/connections"
import { PageHeader } from "@/components/page-header"

export const metadata: Metadata = { title: "Connections" }

export default function ConnectionsPage() {
  return (
    <>
      <PageHeader
        title="Connections"
        description="OSINT sources Lumen can query during an investigation. Connect a provider with your own API key."
      />
      <ConnectionsGrid />
    </>
  )
}
