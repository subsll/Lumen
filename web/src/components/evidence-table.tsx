"use client"

import Link from "next/link"
import { CopyIcon, ExternalLinkIcon, FileIcon, FolderIcon, GlobeIcon } from "lucide-react"
import { toast } from "sonner"

import { type Column, DataTable, DotPill, type Paging, RowTile } from "@/components/data-table"
import { PlatformIcon } from "@/components/platform-icon"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { formatBytes, formatUTC, INTEGRITY_LABEL, shortHash } from "@/lib/format"
import { detectPlatform } from "@/lib/platforms"
import type { Evidence, IntegrityStatus } from "@/lib/types"

const INTEGRITY_DOT: Record<IntegrityStatus, string> = {
  verified: "bg-emerald-500",
  failed: "bg-red-500",
  unverified: "bg-neutral-400",
}

const exhibit = (e: Evidence) => `E${String(e.number).padStart(3, "0")}`

function columns(showCase: boolean): Column<Evidence>[] {
  const cols: Column<Evidence>[] = [
    {
      id: "exhibit",
      label: "Exhibit",
      locked: true,
      sort: (e) => e.number,
      csv: (e) => `${e.exhibit_ref} ${e.title}`,
      className: "w-full max-w-0 min-w-64",
      cell: (e) => {
        const platform = detectPlatform(e.source)
        return (
          <span className="flex min-w-0 items-center gap-3">
            <RowTile>
              {platform ? (
                <PlatformIcon platform={platform} className="size-[18px]" />
              ) : e.kind === "web_capture" ? (
                <GlobeIcon className="size-[18px]" />
              ) : (
                <FileIcon className="size-[18px]" />
              )}
            </RowTile>
            <span className="min-w-0">
              <span className="flex items-baseline gap-2">
                <span className="truncate font-medium">{e.title}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{exhibit(e)}</span>
              </span>
              <span className="block truncate text-[0.8rem] text-muted-foreground">
                {e.snapshot_count > 1 ? `${e.snapshot_count} snapshots · ` : ""}
                {e.source || (e.kind === "web_capture" ? "Web capture" : "File")}
              </span>
            </span>
          </span>
        )
      },
    },
  ]
  if (showCase)
    cols.push({
      id: "case",
      label: "Case",
      sort: (e) => e.case_reference,
      csv: (e) => e.case_reference,
      cell: (e) => <span className="font-mono text-xs text-muted-foreground">{e.case_reference}</span>,
    })
  cols.push(
    {
      id: "integrity",
      label: "Integrity",
      sort: (e) => e.integrity_status,
      csv: (e) => e.integrity_status,
      cell: (e) => <DotPill dot={INTEGRITY_DOT[e.integrity_status]}>{INTEGRITY_LABEL[e.integrity_status]}</DotPill>,
    },
    {
      id: "sha256",
      label: "SHA-256",
      csv: (e) => e.primary_sha256,
      cell: (e) => (
        <span className="font-mono text-xs text-muted-foreground" title={e.primary_sha256}>
          {shortHash(e.primary_sha256, 12)}
        </span>
      ),
    },
    {
      id: "size",
      label: "Size",
      sort: (e) => e.total_bytes,
      csv: (e) => String(e.total_bytes),
      cell: (e) => <span className="tabular-nums">{formatBytes(e.total_bytes)}</span>,
    },
    {
      id: "files",
      label: "Files",
      optional: true,
      sort: (e) => e.artifact_count,
      csv: (e) => String(e.artifact_count),
      cell: (e) => <span className="tabular-nums">{e.artifact_count}</span>,
    },
    {
      id: "method",
      label: "Method",
      optional: true,
      sort: (e) => e.acquisition_method,
      csv: (e) => e.acquisition_method,
      cell: (e) => <span className="text-muted-foreground">{e.acquisition_method || "—"}</span>,
    },
    {
      id: "acquired",
      label: "Acquired",
      sort: (e) => e.acquired_at,
      csv: (e) => e.acquired_at,
      cell: (e) => <span className="text-muted-foreground tabular-nums">{formatUTC(e.acquired_at)}</span>,
    },
  )
  return cols
}

export function EvidenceTable({
  items,
  total,
  paging,
  showCase = false,
  tableId = showCase ? "evidence" : "case-evidence",
}: {
  items: Evidence[]
  total: number
  paging?: Paging
  showCase?: boolean
  tableId?: string
}) {
  return (
    <DataTable
      id={tableId}
      title="All exhibits"
      count={total}
      rows={items}
      columns={columns(showCase)}
      rowKey={(e) => e.id}
      rowHref={(e) => `/evidence/${e.id}`}
      searchText={(e) => [e.title, e.source, e.exhibit_ref, e.primary_sha256, e.case_reference].join(" ")}
      exportName={showCase ? "lumen-evidence" : `${items[0]?.case_reference ?? "case"}-evidence`}
      paging={paging}
      rowActions={(e) => (
        <>
          <DropdownMenuItem asChild>
            <Link href={`/evidence/${e.id}`}>
              <ExternalLinkIcon /> Open exhibit
            </Link>
          </DropdownMenuItem>
          {showCase && (
            <DropdownMenuItem asChild>
              <Link href={`/cases/${e.case_id}`}>
                <FolderIcon /> Open case
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!e.primary_sha256}
            onSelect={() => navigator.clipboard.writeText(e.primary_sha256).then(() => toast.success("SHA-256 copied"))}
          >
            <CopyIcon /> Copy SHA-256
          </DropdownMenuItem>
        </>
      )}
    />
  )
}
