import type { Metadata } from "next"
import Link from "next/link"
import { ArrowRightIcon } from "lucide-react"

import { PageHeader } from "@/components/page-header"
import { PageTextDiff, ScreenshotCompare } from "@/components/snapshot-compare"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api } from "@/lib/api"
import { formatUTC, roleLabel, shortHash } from "@/lib/format"
import { artifactByRole, COMPARED_ROLES, compareFields, diffSets, dnsRecords, timeBetween } from "@/lib/snapshots"
import type { Evidence, SnapshotSeries } from "@/lib/types"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Compare snapshots" }

function Status({ changed }: { changed: boolean }) {
  return changed ? (
    <span className="rounded-sm border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-800 dark:text-amber-300">Changed</span>
  ) : (
    <span className="text-[11px] text-muted-foreground">Same</span>
  )
}

function Picker({ items, side, a, b, id }: { items: Evidence[]; side: "a" | "b"; a: string; b: string; id: string }) {
  const current = side === "a" ? a : b
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-6 text-xs font-semibold text-muted-foreground uppercase">{side}</span>
      {items.map((s, i) => {
        const href = `/evidence/${id}/compare?a=${side === "a" ? s.id : a}&b=${side === "b" ? s.id : b}`
        return (
          <Link
            key={s.id}
            href={href}
            aria-current={s.id === current ? "true" : undefined}
            className={cn(
              "rounded-md border px-2.5 py-1.5 text-xs transition-colors",
              s.id === current ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <span className="font-medium">#{i + 1}</span> {formatUTC(s.acquired_at)}
          </Link>
        )
      })}
    </div>
  )
}

export default async function ComparePage({ params, searchParams }: PageProps<"/evidence/[id]/compare">) {
  const { id } = await params
  const sp = await searchParams
  const { items } = await api<SnapshotSeries>(`/api/evidence/${id}/snapshots`)

  const pick = (v: string | string[] | undefined) => items.find((s) => s.id === v)
  const idx = Math.max(0, items.findIndex((s) => s.id === id))
  const A = pick(sp.a) ?? items[Math.max(0, idx - 1)]
  const B = pick(sp.b) ?? items[idx === 0 ? Math.min(1, items.length - 1) : idx]
  const num = (e: Evidence) => items.findIndex((s) => s.id === e.id) + 1
  const label = (e: Evidence) => `#${num(e)} · ${formatUTC(e.acquired_at)}`

  const fields = compareFields(A.capture, B.capture)
  const dns = diffSets(dnsRecords(A.capture), dnsRecords(B.capture))
  const shotA = artifactByRole(A, "screenshot")
  const shotB = artifactByRole(B, "screenshot")
  const htmlA = artifactByRole(A, "html")
  const htmlB = artifactByRole(B, "html")
  const changedCount = fields.filter((f) => f.changed).length

  return (
    <>
      <PageHeader
        eyebrow={
          <span className="flex flex-wrap items-center gap-1.5">
            <Link href={`/cases/${A.case_id}`} className="hover:text-foreground">
              {A.case_reference}
            </Link>
            <span>/</span>
            <Link href={`/evidence/${id}`} className="hover:text-foreground">
              {items[0].title}
            </Link>
          </span>
        }
        title="Compare snapshots"
        description={
          items.length < 2
            ? "This page has only been captured once. Capture it again from the exhibit page to compare."
            : `${items.length} snapshots of ${items[0].capture?.requested_url || items[0].source}. Pick any two.`
        }
      />

      {items.length >= 2 && (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3">
              <Picker items={items} side="a" a={A.id} b={B.id} id={id} />
              <Picker items={items} side="b" a={A.id} b={B.id} id={id} />
              <div className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
                <Link href={`/evidence/${A.id}`} className="font-mono text-xs text-primary hover:underline">
                  {A.exhibit_ref}
                </Link>
                <ArrowRightIcon className="size-4 text-muted-foreground" />
                <Link href={`/evidence/${B.id}`} className="font-mono text-xs text-primary hover:underline">
                  {B.exhibit_ref}
                </Link>
                <span className="text-muted-foreground">
                  {A.id === B.id ? "Same snapshot on both sides" : `${timeBetween(A.acquired_at, B.acquired_at)} apart`}
                </span>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Page and network</CardTitle>
                <CardDescription>
                  {changedCount === 0 ? "No differences in these details." : `${changedCount} of ${fields.length} details differ.`}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[22%]">Detail</TableHead>
                      <TableHead className="w-[34%]">A · #{num(A)}</TableHead>
                      <TableHead className="w-[34%]">B · #{num(B)}</TableHead>
                      <TableHead className="w-[10%]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fields.map((f) => (
                      <TableRow key={f.label} className={cn(f.changed && "bg-amber-500/5")}>
                        <TableCell className="align-top text-xs text-muted-foreground">{f.label}</TableCell>
                        <TableCell className="align-top text-xs break-all whitespace-normal">{f.a}</TableCell>
                        <TableCell className={cn("align-top text-xs break-all whitespace-normal", f.changed && "font-medium")}>{f.b}</TableCell>
                        <TableCell className="align-top">
                          <Status changed={f.changed} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <div className="flex flex-col gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Files and hashes</CardTitle>
                  <CardDescription>A different SHA-256 means the bytes differ. Each file was sealed when its snapshot was taken.</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[22%]">File</TableHead>
                        <TableHead className="w-[34%]">A · SHA-256</TableHead>
                        <TableHead className="w-[34%]">B · SHA-256</TableHead>
                        <TableHead className="w-[10%]" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {COMPARED_ROLES.map((role) => {
                        const x = artifactByRole(A, role)
                        const y = artifactByRole(B, role)
                        if (!x && !y) return null
                        return (
                          <TableRow key={role}>
                            <TableCell className="text-xs">{roleLabel(role)}</TableCell>
                            <TableCell className="font-mono text-[11px] text-muted-foreground" title={x?.sha256}>
                              {x ? shortHash(x.sha256, 16) : "—"}
                            </TableCell>
                            <TableCell className="font-mono text-[11px] text-muted-foreground" title={y?.sha256}>
                              {y ? shortHash(y.sha256, 16) : "—"}
                            </TableCell>
                            <TableCell>
                              <Status changed={x?.sha256 !== y?.sha256} />
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                  <p className="mt-3 text-xs text-muted-foreground">
                    The metadata and DNS files record when they were made, so their hashes always differ; compare the DNS records themselves instead.
                    Screenshots and HTML often differ by a few bytes because of ads, clocks or tracking IDs, so check what actually changed below.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>DNS records</CardTitle>
                  <CardDescription>
                    {dns.added.length + dns.removed.length === 0
                      ? `All ${dns.same.length} records are the same (TTLs ignored).`
                      : `${dns.added.length} added, ${dns.removed.length} removed, ${dns.same.length} unchanged (TTLs ignored).`}
                  </CardDescription>
                </CardHeader>
                {dns.added.length + dns.removed.length > 0 && (
                  <CardContent>
                    <ul className="space-y-1 font-mono text-xs">
                      {dns.removed.map((r) => (
                        <li key={`-${r}`} className="rounded-sm bg-red-500/10 px-2 py-1 break-all text-red-900 dark:text-red-200">
                          − {r}
                        </li>
                      ))}
                      {dns.added.map((r) => (
                        <li key={`+${r}`} className="rounded-sm bg-emerald-500/10 px-2 py-1 break-all text-emerald-900 dark:text-emerald-200">
                          + {r}
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                )}
              </Card>
            </div>
          </div>

          {shotA && shotB && (
            <Card>
              <CardHeader>
                <CardTitle>Screenshots</CardTitle>
                <CardDescription>
                  A is {label(A)}, B is {label(B)}.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScreenshotCompare a={shotA} b={shotB} labelA={`A · ${label(A)}`} labelB={`B · ${label(B)}`} />
              </CardContent>
            </Card>
          )}

          {htmlA && htmlB && (
            <Card>
              <CardHeader>
                <CardTitle>Page text</CardTitle>
                <CardDescription>Lines removed since A are struck through in red; lines new in B are green.</CardDescription>
              </CardHeader>
              <CardContent>
                <PageTextDiff a={htmlA} b={htmlB} />
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  )
}
