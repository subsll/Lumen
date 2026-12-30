import type { Metadata } from "next"

import { IntegrationsGrid } from "@/components/integrations"
import { PageHeader } from "@/components/page-header"
import { api } from "@/lib/api"
import type { Integration } from "@/lib/types"

export const metadata: Metadata = { title: "Integrations" }

export default async function IntegrationsPage() {
  const { items } = await api<{ items: Integration[] }>("/api/integrations")
  return (
    <>
      <PageHeader
        title="Integrations"
        description="Outside sources Lumen can query during an investigation. Connect one with your own API key."
      />
      <IntegrationsGrid connected={items} />
    </>
  )
}
