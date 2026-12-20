import type { Metadata } from "next"
import Link from "next/link"
import { RadarIcon, ServerIcon } from "lucide-react"

import { AlertsInbox, KindIcon, NewMonitorDialog, NotificationToggle, OutcomeStrip, StatusChip } from "@/components/monitors"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api } from "@/lib/api"
import { intervalLabel, timeAgo } from "@/lib/monitors"
import type { CasePage, CollectorStatus, Monitor, MonitorAlert } from "@/lib/types"

export const metadata: Metadata = { title: "Monitors" }

export default async function MonitorsPage() {
  const [monitors, alerts, collector, cases] = await Promise.all([
    api<{ items: Monitor[] }>("/api/monitors"),
    api<{ items: MonitorAlert[]; unread: number }>("/api/monitor-alerts"),
    api<CollectorStatus>("/api/collector?remote=0"),
    api<CasePage>("/api/cases?status=open&limit=100"),
  ])
  const items = monitors.items
  return (
    <>
      <PageHeader
        title="Monitors"
        description="Pages and files watched by your collector. Every change, removal or return is captured, signed and added to its case."
        actions={
          <div className="flex flex-wrap gap-2">
            <NotificationToggle />
            <NewMonitorDialog cases={cases.items} paired={collector.paired} />
          </div>
        }
      />
      {!collector.paired && (
        <Card className="flex flex-row items-center gap-3 p-4">
          <ServerIcon className="size-5 shrink-0 text-muted-foreground" />
          <p className="flex-1 text-sm">
            Monitors run on a <span className="font-medium">Lumen Collector</span>, a small server you deploy so checks come from its IP address and
            keep running while this computer is off.
          </p>
          <Button asChild variant="outline">
            <Link href="/settings#collector">Pair a collector</Link>
          </Button>
        </Card>
      )}
      {collector.paired && collector.last_sync_error && (
        <Card className="border-destructive/40 p-4 text-sm text-destructive">Last sync with the collector failed: {collector.last_sync_error}</Card>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        {items.length === 0 ? (
          <Empty className="h-fit border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <RadarIcon />
              </EmptyMedia>
              <EmptyTitle>Nothing monitored yet</EmptyTitle>
              <EmptyDescription>
                Watch a page or file for changes and removal. On any web capture you can also choose &ldquo;Monitor this&rdquo;.
              </EmptyDescription>
            </EmptyHeader>
            {collector.paired && (
              <EmptyContent>
                <NewMonitorDialog cases={cases.items} paired />
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <Card className="h-fit py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Target</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last 30 checks</TableHead>
                  <TableHead className="pr-4 text-right">Last check</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((m) => (
                  <TableRow key={m.id} className="relative">
                    <TableCell className="max-w-[300px] pl-4">
                      <div className="flex items-start gap-2">
                        <KindIcon kind={m.kind} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <Link href={`/monitors/${m.id}`} className="block truncate font-medium after:absolute after:inset-0">
                            {m.title || m.url}
                          </Link>
                          <div className="truncate text-xs text-muted-foreground">
                            <span className="font-mono">{m.case_reference}</span> · {m.url}
                          </div>
                        </div>
                        {m.unread_alerts > 0 && (
                          <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 text-[10px] leading-4 font-medium text-primary-foreground">
                            {m.unread_alerts}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusChip monitor={m} />
                    </TableCell>
                    <TableCell>
                      <OutcomeStrip outcomes={m.recent} />
                    </TableCell>
                    <TableCell className="pr-4 text-right text-xs whitespace-nowrap text-muted-foreground">
                      <div>{timeAgo(m.last_check_at)}</div>
                      <div>{intervalLabel(m.interval_seconds).replace("Every ", "every ")}</div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
        <AlertsInbox alerts={alerts.items.slice(0, 30)} />
      </div>
    </>
  )
}
