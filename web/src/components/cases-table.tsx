"use client"

import Link from "next/link"
import { CopyIcon, ExternalLinkIcon, FolderIcon } from "lucide-react"
import { toast } from "sonner"

import { PriorityLabel, TagList } from "@/components/badges"
import { type Column, DataTable, DotPill, type Paging, RowTile } from "@/components/data-table"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { formatBytes, formatUTC, statusLabel } from "@/lib/format"
import type { Case, CaseStatus } from "@/lib/types"

const STATUS_DOT: Record<CaseStatus, string> = {
  intake: "bg-neutral-400",
  active: "bg-emerald-500",
  review: "bg-amber-500",
  closed: "bg-foreground",
  archived: "bg-neutral-500",
}

const PRIORITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 } as const

const COLUMNS: Column<Case>[] = [
  {
    id: "case",
    label: "Case",
    locked: true,
    sort: (c) => c.reference,
    csv: (c) => `${c.reference} ${c.title}`,
    className: "w-full max-w-0 min-w-64",
    cell: (c) => (
      <span className="flex min-w-0 items-center gap-3">
        <RowTile>
          <FolderIcon className="size-[18px]" />
        </RowTile>
        <span className="min-w-0">
          <span className="block truncate font-medium">{c.title}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">{c.reference}</span>
        </span>
      </span>
    ),
  },
  {
    id: "status",
    label: "Status",
    sort: (c) => c.status,
    csv: (c) => c.status,
    cell: (c) => <DotPill dot={STATUS_DOT[c.status]}>{statusLabel(c.status)}</DotPill>,
  },
  {
    id: "priority",
    label: "Priority",
    sort: (c) => PRIORITY_RANK[c.priority],
    csv: (c) => c.priority,
    cell: (c) => <PriorityLabel priority={c.priority} />,
  },
  {
    id: "tags",
    label: "Tags",
    csv: (c) => c.tags.join(" "),
    cell: (c) => <TagList tags={c.tags} />,
  },
  {
    id: "evidence",
    label: "Evidence",
    sort: (c) => c.evidence_count,
    csv: (c) => String(c.evidence_count),
    cell: (c) => <span className="tabular-nums">{c.evidence_count}</span>,
  },
  {
    id: "size",
    label: "Size",
    optional: true,
    sort: (c) => c.total_bytes,
    csv: (c) => String(c.total_bytes),
    cell: (c) => <span className="tabular-nums">{formatBytes(c.total_bytes)}</span>,
  },
  {
    id: "created",
    label: "Opened",
    optional: true,
    sort: (c) => c.created_at,
    csv: (c) => c.created_at,
    cell: (c) => <span className="text-muted-foreground tabular-nums">{formatUTC(c.created_at)}</span>,
  },
  {
    id: "updated",
    label: "Updated",
    sort: (c) => c.updated_at,
    csv: (c) => c.updated_at,
    cell: (c) => <span className="text-muted-foreground tabular-nums">{formatUTC(c.updated_at)}</span>,
  },
]

export function CasesTable({ items, total, title, paging }: { items: Case[]; total: number; title: string; paging: Paging }) {
  return (
    <DataTable
      id="cases"
      title={title}
      count={total}
      rows={items}
      columns={COLUMNS}
      rowKey={(c) => c.id}
      rowHref={(c) => `/cases/${c.id}`}
      searchText={(c) => [c.reference, c.title, c.tags.join(" ")].join(" ")}
      exportName="lumen-cases"
      paging={paging}
      rowActions={(c) => (
        <>
          <DropdownMenuItem asChild>
            <Link href={`/cases/${c.id}`}>
              <ExternalLinkIcon /> Open case
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigator.clipboard.writeText(c.reference).then(() => toast.success("Reference copied"))}>
            <CopyIcon /> Copy reference
          </DropdownMenuItem>
        </>
      )}
    />
  )
}
