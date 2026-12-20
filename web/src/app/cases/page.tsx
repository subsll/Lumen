import type { Metadata } from "next"
import Link from "next/link"
import { FolderOpenIcon } from "lucide-react"

import { CasesTable } from "@/components/cases-table"
import { NewCaseDialog } from "@/components/case-dialogs"
import { PageHeader } from "@/components/page-header"
import { readPage } from "@/components/pagination"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { api } from "@/lib/api"
import { STATUSES } from "@/lib/format"
import type { CasePage } from "@/lib/types"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Cases" }

export default async function CasesPage({ searchParams }: PageProps<"/cases">) {
  const sp = await searchParams
  const filter = typeof sp.status === "string" ? sp.status : ""
  const { page, size, query } = readPage(sp)
  const data = await api<CasePage>(`/api/cases?${query}${filter ? `&status=${encodeURIComponent(filter)}` : ""}`)
  const cases = data.items
  const count = (s: string) => data.counts[s as keyof typeof data.counts] ?? 0

  return (
    <>
      <PageHeader title="Cases" description="Every investigation, from intake to archive." actions={<NewCaseDialog />} />

      <nav className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1">
        {[{ value: "", label: "All" }, ...STATUSES].map((s) => (
          <Link
            key={s.value}
            href={s.value ? `/cases?status=${s.value}` : "/cases"}
            className={cn(
              "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors",
              filter === s.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {s.label}
            <span className="ml-1.5 rounded-full border bg-background px-1.5 py-px text-xs text-muted-foreground tabular-nums">{s.value ? count(s.value) : data.all}</span>
          </Link>
        ))}
      </nav>

      {cases.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderOpenIcon />
            </EmptyMedia>
            <EmptyTitle>{filter ? "No cases in this stage" : "No cases yet"}</EmptyTitle>
            <EmptyDescription>Open a case to start collecting and preserving evidence.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <NewCaseDialog />
          </EmptyContent>
        </Empty>
      ) : (
        <CasesTable
          items={cases}
          total={data.total}
          title={filter ? `${STATUSES.find((x) => x.value === filter)?.label ?? filter} cases` : "All cases"}
          paging={{ total: data.total, page, size, pathname: "/cases", searchParams: sp }}
        />
      )}
    </>
  )
}
