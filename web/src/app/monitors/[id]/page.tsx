import type { Metadata } from "next"
import Link from "next/link"
import { ExternalLinkIcon } from "lucide-react"

import { AlertsInbox, KindIcon, MonitorControls, OutcomeChip, OutcomeStrip, StatusChip } from "@/components/monitors"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api } from "@/lib/api"
import { formatUTC, shortHash } from "@/lib/format"
import { intervalLabel, timeAgo } from "@/lib/monitors"
import type { Monitor, MonitorAlert, MonitorCheck } from "@/lib/types"

type Detail = { monitor: Monitor; checks: MonitorCheck[]; alerts: MonitorAlert[] }

export async function generateMetadata({ params }: PageProps<"/monitors/[id]">): Promise<Metadata> {
  const { id } = await params
  const d = await api<Detail>(`/api/monitors/${id}`)
  return { title: d.monitor.title || d.monitor.url }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

export default async function MonitorPage({ params }: PageProps<"/monitors/[id]">) {
  const { id } = await params
  const { monitor: m, checks, alerts } = await api<Detail>(`/api/monitors/${id}`)
  return (
    <>
      <PageHeader
        eyebrow={
          <span className="text-sm text-muted-foreground">
            <Link href="/monitors" className="hover:underline">
              Monitors
            </Link>{" "}
            /{" "}
            <Link href={`/cases/${m.case_id}`} className="font-mono hover:underline">
              {m.case_reference}
            </Link>
          </span>
        }
        title={
          <span className="flex items-center gap-2">
            <KindIcon kind={m.kind} className="size-6 shrink-0 text-muted-foreground" />
            <span className="truncate">{m.title || m.url}</span>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusChip monitor={m} />
            <span>{intervalLabel(m.interval_seconds)}</span>
            <span>· last checked {timeAgo(m.last_check_at)}</span>
            {m.last_reason && <span>· {m.last_reason}</span>}
          </span>
        }
        actions={<MonitorControls monitor={m} />}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Checks</CardTitle>
              <CardDescription>
                Every observation, exactly as the collector signed it. Captures are made on the first check and whenever something changes.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <OutcomeStrip outcomes={m.recent} />
              {checks.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {m.pending_push ? "Waiting to reach the collector." : "The first check runs within a minute; results arrive at the next sync."}
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Checked</TableHead>
                      <TableHead>Result</TableHead>
                      <TableHead>Details</TableHead>
                      <TableHead className="text-right">Capture</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {checks.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="text-xs whitespace-nowrap">{formatUTC(c.checked_at)}</TableCell>
                        <TableCell>
                          <OutcomeChip outcome={c.outcome} />
                        </TableCell>
                        <TableCell className="max-w-[280px] text-xs text-muted-foreground">
                          <div className="truncate">
                            {c.http_status > 0 && <span>HTTP {c.http_status} · </span>}
                            {c.outcome === "changed" && m.kind === "web" && (
                              <span>
                                +{c.lines_added} / −{c.lines_removed} lines ·{" "}
                              </span>
                            )}
                            {c.reason || c.title}
                          </div>
                          {c.content_sha256 && (
                            <div className="font-mono" title={c.content_sha256}>
                              {m.kind === "web" ? "text" : "file"} {shortHash(c.content_sha256, 16)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right text-xs whitespace-nowrap">
                          {c.evidence_id ? (
                            <Link href={`/evidence/${c.evidence_id}`} title={c.exhibit ?? undefined} className="font-mono text-primary hover:underline">
                              {c.exhibit?.split("-").pop()}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Monitor</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-2 text-sm">
                <Row label="URL">
                  <a href={m.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-mono text-xs break-all hover:underline">
                    {m.url} <ExternalLinkIcon className="size-3 shrink-0" />
                  </a>
                </Row>
                <Row label="Type">{m.kind === "file" ? "File (downloaded and hashed)" : "Web page (visible text compared)"}</Row>
                {m.selector && <Row label="Watching">{<code className="text-xs">{m.selector}</code>}</Row>}
                {m.ignore_patterns.length > 0 && (
                  <Row label="Ignoring">
                    {m.ignore_patterns.map((p) => (
                      <code key={p} className="block text-xs">
                        {p}
                      </code>
                    ))}
                  </Row>
                )}
                <Row label="Case">
                  <Link href={`/cases/${m.case_id}`} className="hover:underline">
                    <span className="font-mono text-xs">{m.case_reference}</span> {m.case_title}
                  </Link>
                </Row>
                <Row label="Exhibits">
                  {m.evidence_root ? (
                    <Link href={`/evidence/${m.evidence_root}#snapshots`} className="text-primary hover:underline">
                      Series from {m.root_exhibit}
                    </Link>
                  ) : (
                    "none yet"
                  )}
                </Row>
                <Row label="Checks">
                  {m.check_count} · {m.capture_count} captured
                </Row>
                <Row label="Last change">{m.last_change_at ? formatUTC(m.last_change_at) : "none"}</Row>
                <Row label="Created">{formatUTC(m.created_at)}</Row>
              </dl>
            </CardContent>
          </Card>
          <AlertsInbox alerts={alerts} title="Alerts" showMonitor={false} monitorId={m.id} />
        </div>
      </div>
    </>
  )
}
