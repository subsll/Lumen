"use client"

import Link from "next/link"
import { CopyIcon, ExternalLinkIcon, FileIcon, FolderIcon, GlobeIcon } from "lucide-react"
import { toast } from "sonner"

import { RatingBadge } from "@/components/badges"
import { type Column, DataTable, DotPill, type Paging, RowTile } from "@/components/data-table"
import { PlatformIcon } from "@/components/platform-icon"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { formatBytes, formatDate, formatUTC, INTEGRITY_LABEL, shortHash } from "@/lib/format"
import { detectPlatform, sourceName } from "@/lib/platforms"
import type { Evidence, IntegrityStatus } from "@/lib/types"
import { cn } from "@/lib/utils"

const INTEGRITY_DOT: Record<IntegrityStatus, string> = {
  verified: "bg-emerald-500",
  failed: "bg-red-500",
  unverified: "bg-neutral-400",
}

/** One line of free text, cut off to fit; the full text shows on hover. */
function Clip({ text, className }: { text: string; className?: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>
  return (
    <span className={cn("block max-w-44 truncate", className)} title={text}>
      {text}
    </span>
  )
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
        const platform = detectPlatform(e.url || e.source)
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
                {e.url || e.source || (e.kind === "web_capture" ? "Web capture" : "File")}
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
  // In the order of a collection plan; the exhibit column above is its ID.
  cols.push(
    {
      id: "task",
      label: "Task",
      sort: (e) => e.task,
      csv: (e) => e.task,
      cell: (e) => <Clip text={e.task} className="max-w-36" />,
    },
    {
      id: "source",
      label: "Source",
      sort: (e) => sourceName(e.source, e.url),
      csv: (e) => sourceName(e.source, e.url),
      cell: (e) => <Clip text={sourceName(e.source, e.url)} className="max-w-36" />,
    },
    {
      id: "acquired",
      label: "Date",
      sort: (e) => e.acquired_at,
      csv: (e) => e.acquired_at,
      cell: (e) => (
        <span className="text-muted-foreground tabular-nums" title={formatUTC(e.acquired_at, true)}>
          {formatDate(e.acquired_at)}
        </span>
      ),
    },
    {
      id: "url",
      label: "URL",
      sort: (e) => e.url,
      csv: (e) => e.url,
      cell: (e) => <Clip text={e.url} className="font-mono text-xs text-muted-foreground" />,
    },
    {
      id: "key_info",
      label: "Key info",
      sort: (e) => e.key_info,
      csv: (e) => e.key_info,
      cell: (e) => <Clip text={e.key_info} className="max-w-56" />,
    },
    {
      id: "tags",
      label: "Tags",
      sort: (e) => e.tags.join(", "),
      csv: (e) => e.tags.join(", "),
      cell: (e) => <Clip text={e.tags.join(", ")} className="max-w-32 text-muted-foreground" />,
    },
    {
      id: "rating",
      label: "Rating",
      sort: (e) => e.rating || "~", // unrated last
      csv: (e) => e.rating,
      cell: (e) => <RatingBadge evidence={e} />,
    },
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
      optional: true,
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
      optional: true,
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
  )
  return cols
}

export function EvidenceTable({
  items,
  total,
  paging,
  showCase = false,
  // Settings saved before the collection plan columns existed would keep them hidden, hence "-plan".
  tableId = showCase ? "evidence-plan" : "case-evidence-plan",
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
      searchText={(e) => [e.title, e.source, e.url, e.task, e.key_info, e.tags.join(" "), e.rating, e.exhibit_ref, e.primary_sha256, e.case_reference].join(" ")}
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
