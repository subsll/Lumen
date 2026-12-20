"use client"

import { type ReactNode, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  CloudDownloadIcon,
  EllipsisVerticalIcon,
  GripVerticalIcon,
  ListFilterIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"

import type { SearchParams } from "@/components/pagination"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

export type Column<T> = {
  id: string
  label: string
  /** Always shown, always first: the column that identifies the row. */
  locked?: boolean
  /** Hidden until added in table settings. */
  optional?: boolean
  sort?: (row: T) => string | number
  csv?: (row: T) => string
  cell: (row: T) => ReactNode
  className?: string
}

export type Paging = {
  total: number
  page: number
  size: number
  pathname: string
  searchParams: SearchParams
  pageParam?: string
  sizeParam?: string
}

type Prefs = { order: string[]; visible: string[]; paging: "numbered" | "more" }

const SIZES = [10, 25, 50, 100]

function defaults<T>(columns: Column<T>[]): Prefs {
  return {
    order: columns.map((c) => c.id),
    visible: columns.filter((c) => !c.optional).map((c) => c.id),
    paging: "numbered",
  }
}

function loadPrefs<T>(key: string, columns: Column<T>[]): Prefs {
  const base = defaults(columns)
  try {
    const saved = JSON.parse(localStorage.getItem(`lumen.table.${key}`) ?? "null") as Prefs | null
    if (!saved) return base
    // Keep saved order, but drop columns that no longer exist and append new ones.
    const ids = new Set(base.order)
    const order = [...saved.order.filter((id) => ids.has(id)), ...base.order.filter((id) => !saved.order.includes(id))]
    return { order, visible: saved.visible.filter((id) => ids.has(id)), paging: saved.paging === "more" ? "more" : "numbered" }
  } catch {
    return base
  }
}

export function DataTable<T>({
  id,
  title,
  count,
  rows,
  columns,
  rowKey,
  rowHref,
  searchText,
  rowActions,
  paging,
  exportName,
}: {
  /** Settings are remembered per table under this key. */
  id: string
  title: string
  count: number
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  rowHref: (row: T) => string
  searchText: (row: T) => string
  rowActions?: (row: T) => ReactNode
  paging?: Paging
  exportName: string
}) {
  const [prefs, setPrefs] = useState<Prefs>(() => defaults(columns))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // localStorage only exists in the browser.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => setPrefs(loadPrefs(id, columns)), [id])

  const savePrefs = (p: Prefs) => {
    setPrefs(p)
    localStorage.setItem(`lumen.table.${id}`, JSON.stringify(p))
  }

  const byId = new Map(columns.map((c) => [c.id, c]))
  const locked = columns.filter((c) => c.locked)
  const shown = [
    ...locked,
    ...prefs.order.map((cid) => byId.get(cid)).filter((c): c is Column<T> => !!c && !c.locked && prefs.visible.includes(c.id)),
  ]

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    let out = q ? rows.filter((r) => searchText(r).toLowerCase().includes(q)) : rows
    const col = sort && columns.find((c) => c.id === sort.id)
    if (col?.sort) {
      const get = col.sort
      out = [...out].sort((a, b) => {
        const x = get(a)
        const y = get(b)
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort!.dir
      })
    }
    return out
  }, [rows, query, sort, columns, searchText])

  const keys = visibleRows.map(rowKey)
  const nSelected = keys.filter((k) => selected.has(k)).length
  const allState = nSelected === 0 ? false : nSelected === keys.length ? true : "indeterminate"

  const toggleSort = (cid: string) =>
    setSort((s) => (s?.id !== cid ? { id: cid, dir: 1 } : s.dir === 1 ? { id: cid, dir: -1 } : null))

  const exportCsv = () => {
    const pick = nSelected > 0 ? visibleRows.filter((r) => selected.has(rowKey(r))) : visibleRows
    const cols = shown.filter((c) => c.csv)
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const lines = [cols.map((c) => esc(c.label)), ...pick.map((r) => cols.map((c) => esc(c.csv!(r))))].map((l) => l.join(","))
    const url = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/csv" }))
    const a = Object.assign(document.createElement("a"), { href: url, download: `${exportName}.csv` })
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg font-medium">
          {title} <span className="text-muted-foreground tabular-nums">{count}</span>
        </h2>
        <div className="flex items-center gap-2">
          <label className="relative flex-1 sm:w-64 sm:flex-none">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              aria-label={`Search ${title.toLowerCase()} on this page`}
              className="h-9 w-full rounded-lg bg-muted pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>
          <Button variant="outline" className="h-9" onClick={() => setSettingsOpen(true)}>
            <ListFilterIcon /> Filters
          </Button>
          <Button variant="outline" className="h-9" onClick={exportCsv} title={nSelected ? `Export ${nSelected} selected` : "Export rows on this page"}>
            <CloudDownloadIcon /> Export{nSelected > 0 && <span className="text-muted-foreground tabular-nums">{nSelected}</span>}
          </Button>
        </div>
      </div>

      {/* Table */}
      <div className="relative w-full overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-xs font-medium text-muted-foreground [&>th]:h-10 [&>th]:bg-muted/60 [&>th:first-child]:rounded-l-lg [&>th:last-child]:rounded-r-lg">
              <th className="w-10 pl-3 text-left">
                <Checkbox
                  checked={allState}
                  aria-label="Select all rows"
                  onCheckedChange={(v) => setSelected(v ? new Set(keys) : new Set())}
                />
              </th>
              {shown.map((c) => (
                <th key={c.id} className={cn("px-3 text-left font-medium whitespace-nowrap", c.className)}>
                  {c.sort ? (
                    <button type="button" onClick={() => toggleSort(c.id)} className="inline-flex items-center gap-1 hover:text-foreground">
                      {c.label}
                      {sort?.id === c.id ? (
                        sort.dir === 1 ? <ArrowUpIcon className="size-3.5" /> : <ArrowDownIcon className="size-3.5" />
                      ) : (
                        <ChevronsUpDownIcon className="size-3.5 opacity-60" />
                      )}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
              <th className="w-10" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r) => {
              const k = rowKey(r)
              return (
                <tr
                  key={k}
                  data-state={selected.has(k) ? "selected" : undefined}
                  className="group relative transition-colors hover:bg-muted/40 data-[state=selected]:bg-muted/60 [&>td]:border-b [&>td]:py-3.5"
                >
                  <td className="relative z-10 w-10 pl-3">
                    <Checkbox
                      checked={selected.has(k)}
                      aria-label="Select row"
                      onCheckedChange={(v) =>
                        setSelected((s) => {
                          const n = new Set(s)
                          if (v) n.add(k)
                          else n.delete(k)
                          return n
                        })
                      }
                    />
                  </td>
                  {shown.map((c, i) => (
                    <td key={c.id} className={cn("px-3 align-middle whitespace-nowrap", c.className)}>
                      {i === 0 ? (
                        // The whole row opens the record; checkbox and menu sit above this link.
                        <Link href={rowHref(r)} className="after:absolute after:inset-0 focus-visible:outline-none">
                          {c.cell(r)}
                        </Link>
                      ) : (
                        c.cell(r)
                      )}
                    </td>
                  ))}
                  <td className="relative z-10 w-10 pr-1 text-right">
                    {rowActions && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Row actions">
                            <EllipsisVerticalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-44">
                          {rowActions(r)}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </td>
                </tr>
              )
            })}
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={shown.length + 2} className="py-10 text-center text-muted-foreground">
                  No rows on this page match “{query}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {paging && <TableFooterNav paging={paging} mode={prefs.paging} />}

      <TableSettings
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        columns={columns}
        prefs={prefs}
        onApply={(p) => {
          savePrefs(p)
          setSettingsOpen(false)
        }}
      />
    </div>
  )
}

/** Per-page select on the left, page numbers in the middle, Previous/Next on the right. */
function TableFooterNav({ paging, mode }: { paging: Paging; mode: Prefs["paging"] }) {
  const router = useRouter()
  const { total, page, size, pathname, searchParams, pageParam = "page", sizeParam = "size" } = paging
  const last = Math.max(1, Math.ceil(total / size))
  const current = Math.min(page, last)

  const href = (p: number, s = size) => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(searchParams)) if (typeof v === "string") params.set(k, v)
    params.set(sizeParam, String(s))
    if (p > 1) params.set(pageParam, String(p))
    else params.delete(pageParam)
    return `${pathname}?${params.toString()}`
  }

  if (last <= 1 && total <= SIZES[0]) return null

  if (mode === "more") {
    const shownCount = Math.min(total, size)
    return (
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span className="tabular-nums">
          Showing {shownCount} of {total}
        </span>
        {shownCount < total && size < 200 && (
          <Link href={href(1, Math.min(200, size + 25))} scroll={false} className={buttonVariants({ variant: "outline" })}>
            Load more
          </Link>
        )}
      </div>
    )
  }

  const pages = pageList(current, last)
  const nav = buttonVariants({ variant: "outline" })
  return (
    <nav aria-label="Pagination" className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
      <Select value={String(size)} onValueChange={(v) => router.push(href(1, Number(v)), { scroll: false })}>
        <SelectTrigger className="h-9 w-fit gap-2" aria-label="Rows per page">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[...new Set([...SIZES, size])].sort((a, b) => a - b).map((s) => (
            <SelectItem key={s} value={String(s)}>
              {s} per page
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex items-center gap-1">
        {pages.map((p, i) =>
          p === "…" ? (
            <span key={`e${i}`} className="px-2 text-muted-foreground">
              …
            </span>
          ) : (
            <Link
              key={p}
              href={href(p)}
              scroll={false}
              aria-current={p === current ? "page" : undefined}
              className={cn(
                "flex size-9 items-center justify-center rounded-lg text-sm text-muted-foreground tabular-nums hover:text-foreground",
                p === current && "bg-muted font-medium text-foreground",
              )}
            >
              {p}
            </Link>
          ),
        )}
      </div>
      <div className="flex justify-end gap-2">
        {current > 1 && (
          <Link href={href(current - 1)} scroll={false} className={nav}>
            Previous
          </Link>
        )}
        {current < last && (
          <Link href={href(current + 1)} scroll={false} className={nav}>
            Next
          </Link>
        )}
      </div>
    </nav>
  )
}

function pageList(current: number, last: number): (number | "…")[] {
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  const set = new Set([1, last, current - 1, current, current + 1])
  if (current <= 3) [2, 3, 4].forEach((p) => set.add(p))
  if (current >= last - 2) [last - 1, last - 2, last - 3].forEach((p) => set.add(p))
  const sorted = [...set].filter((p) => p >= 1 && p <= last).sort((a, b) => a - b)
  const out: (number | "…")[] = []
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push("…")
    out.push(p)
  })
  return out
}

/** Columns as chips you drag to reorder or remove, columns to add, and the pagination style. */
function TableSettings<T>({
  open,
  onOpenChange,
  columns,
  prefs,
  onApply,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  columns: Column<T>[]
  prefs: Prefs
  onApply: (p: Prefs) => void
}) {
  const [draft, setDraft] = useState(prefs)
  const [dragging, setDragging] = useState<string | null>(null)
  // Start from the saved settings each time the dialog opens.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setDraft(prefs), [open, prefs])

  const byId = new Map(columns.map((c) => [c.id, c]))
  const locked = columns.filter((c) => c.locked)
  const active = draft.order.filter((cid) => draft.visible.includes(cid) && !byId.get(cid)?.locked)
  const available = draft.order.filter((cid) => !draft.visible.includes(cid) && !byId.get(cid)?.locked)

  const move = (from: string, to: string) => {
    if (from === to) return
    const order = draft.order.filter((c) => c !== from)
    order.splice(order.indexOf(to), 0, from)
    setDraft({ ...draft, order })
  }
  const nudge = (cid: string, delta: number) => {
    const i = active.indexOf(cid)
    const target = active[i + delta]
    if (target) move(cid, target)
  }

  const chip = "flex h-9 items-center gap-2 rounded-lg border bg-background pr-2 pl-2 text-sm shadow-xs"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-6 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Table settings</DialogTitle>
          <DialogDescription className="sr-only">Choose, order and paginate the table columns.</DialogDescription>
        </DialogHeader>

        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-medium">Columns</h3>
            <p className="text-sm text-muted-foreground">Drag to reorder. Add or remove columns to customise your view.</p>
          </div>
          <div className="flex flex-wrap gap-2 rounded-xl border bg-muted/50 p-3">
            {locked.map((c) => (
              <span key={c.id} className={cn(chip, "text-muted-foreground opacity-70")} title="Always shown">
                <GripVerticalIcon className="size-4 opacity-50" />
                {c.label}
              </span>
            ))}
            {active.map((cid) => (
              <span
                key={cid}
                draggable
                onDragStart={(e) => {
                  setDragging(cid)
                  e.dataTransfer.effectAllowed = "move"
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  if (dragging) move(dragging, cid)
                }}
                onDragEnd={() => setDragging(null)}
                className={cn(chip, "cursor-grab active:cursor-grabbing", dragging === cid && "opacity-40")}
              >
                <button
                  type="button"
                  className="cursor-grab text-muted-foreground"
                  aria-label={`Move ${byId.get(cid)?.label} (use arrow keys)`}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") nudge(cid, -1)
                    if (e.key === "ArrowRight") nudge(cid, 1)
                  }}
                >
                  <GripVerticalIcon className="size-4" />
                </button>
                <span className="font-medium">{byId.get(cid)?.label}</span>
                <button
                  type="button"
                  className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={`Remove ${byId.get(cid)?.label}`}
                  onClick={() => setDraft({ ...draft, visible: draft.visible.filter((v) => v !== cid) })}
                >
                  <XIcon className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        </section>

        {available.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-sm font-medium">Add columns</h3>
            <div className="flex flex-wrap gap-2">
              {available.map((cid) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setDraft({ ...draft, visible: [...draft.visible, cid] })}
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-muted px-3 text-sm hover:bg-accent"
                >
                  <PlusIcon className="size-4" /> {byId.get(cid)?.label}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-3 border-t pt-5">
          <h3 className="text-sm font-medium">Pagination</h3>
          <div role="radiogroup" className="flex flex-wrap gap-6">
            {(
              [
                ["numbered", "Numbered pagination"],
                ["more", "Load more"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="radio"
                  name="paging"
                  value={value}
                  checked={draft.paging === value}
                  onChange={() => setDraft({ ...draft, paging: value })}
                  className="size-[18px] accent-[var(--brand)]"
                />
                {label}
              </label>
            ))}
          </div>
        </section>

        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" className="px-0 hover:bg-transparent hover:underline" onClick={() => setDraft(defaults(columns))}>
            Reset to default
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={() => onApply(draft)}>
              <CheckIcon /> Apply
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Small outlined pill with a coloured status dot, as used in table cells. */
export function DotPill({ dot, children, className }: { dot: string; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-md border bg-background px-2 text-xs font-medium", className)}>
      <span className={cn("size-1.5 rounded-full", dot)} />
      {children}
    </span>
  )
}

/** Rounded square tile holding a row's icon or logo. */
export function RowTile({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/60 text-muted-foreground", className)}>
      {children}
    </span>
  )
}
