"use client"

import { useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  BellIcon,
  CheckCheckIcon,
  FileIcon,
  GlobeIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  RadarIcon,
  RefreshCwIcon,
  ServerIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SquareIcon,
  UnplugIcon,
} from "lucide-react"
import { toast } from "sonner"

import { PlatformHint } from "@/components/platform-icon"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { send } from "@/lib/client"
import { formatBytes, formatUTC, shortHash } from "@/lib/format"
import { INTERVALS, OUTCOME, monitorStatus, timeAgo } from "@/lib/monitors"
import type { Case, CollectorStatus, Monitor, MonitorAlert, MonitorOutcome } from "@/lib/types"
import { cn } from "@/lib/utils"

// ---- small pieces ----

export function StatusChip({ monitor }: { monitor: Monitor }) {
  const s = monitorStatus(monitor)
  return <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap", s.chip)}>{s.label}</span>
}

export function OutcomeChip({ outcome }: { outcome: MonitorOutcome }) {
  return (
    <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap", OUTCOME[outcome].chip)}>
      {OUTCOME[outcome].label}
    </span>
  )
}

/** The last checks as a strip of coloured ticks, oldest first. */
export function OutcomeStrip({ outcomes, className }: { outcomes: MonitorOutcome[]; className?: string }) {
  const slots = 30
  const pad = Math.max(0, slots - outcomes.length)
  return (
    <div className={cn("flex h-5 items-end gap-px", className)} aria-label={`Last ${outcomes.length} checks`}>
      {Array.from({ length: pad }).map((_, i) => (
        <span key={`p${i}`} className="h-2 w-1 rounded-sm bg-muted" />
      ))}
      {outcomes.map((o, i) => (
        <span
          key={i}
          title={OUTCOME[o].label}
          className={cn("w-1 rounded-sm", OUTCOME[o].dot, o === "unchanged" ? "h-3 opacity-70" : "h-5")}
        />
      ))}
    </div>
  )
}

export function KindIcon({ kind, className }: { kind: Monitor["kind"]; className?: string }) {
  return kind === "file" ? <FileIcon className={className} /> : <GlobeIcon className={className} />
}

// ---- new monitor ----

function guessKind(url: string): "web" | "file" {
  try {
    const p = new URL(url).pathname.toLowerCase()
    return /\.(pdf|docx?|xlsx?|pptx?|csv|zip|rar|7z|txt|json|xml|jpe?g|png|gif|webp|mp4|mov|mp3|wav|apk|exe|dmg|iso)$/.test(p) ? "file" : "web"
  } catch {
    return "web"
  }
}

export function NewMonitorDialog({ cases, caseId, paired }: { cases: Case[]; caseId?: string; paired: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState("")
  const [kind, setKind] = useState<"web" | "file" | "">("")
  const [caseSel, setCaseSel] = useState(caseId ?? (cases.length === 1 ? cases[0].id : ""))
  const [interval, setInterval] = useState(String(6 * 3600))
  const [advanced, setAdvanced] = useState(false)
  const effectiveKind = kind || guessKind(url)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    try {
      const m = await send<Monitor>("POST", "/api/monitors", {
        case_id: caseSel,
        kind: effectiveKind,
        url,
        title: f.get("title"),
        interval_seconds: Number(interval),
        selector: f.get("selector") ?? "",
        ignore_patterns: String(f.get("ignore") ?? "").split("\n"),
      })
      toast.success("Monitor created", { description: "The collector runs the first check within a minute." })
      setOpen(false)
      setUrl("")
      router.push(`/monitors/${m.id}`)
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger asChild>
        <Button disabled={!paired} title={paired ? undefined : "Pair a collector in Settings first"}>
          <RadarIcon /> New monitor
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit} className="grid gap-6">
          <DialogHeader>
            <DialogTitle>Monitor a page or file</DialogTitle>
            <DialogDescription>
              The collector checks it on a schedule from its own IP address. The first check and every change, removal or return is captured,
              signed, and added to the case as evidence.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="mon-url">URL</FieldLabel>
              <Input id="mon-url" type="url" required placeholder="https://" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} />
              <PlatformHint value={url} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="mon-kind">Type</FieldLabel>
                <Select value={effectiveKind} onValueChange={(v) => setKind(v as "web" | "file")}>
                  <SelectTrigger id="mon-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="web">Web page</SelectItem>
                    <SelectItem value="file">File (download and hash)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="mon-interval">Check</FieldLabel>
                <Select value={interval} onValueChange={setInterval}>
                  <SelectTrigger id="mon-interval" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INTERVALS.map((i) => (
                      <SelectItem key={i.value} value={String(i.value)}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            {!caseId && (
              <Field>
                <FieldLabel htmlFor="mon-case">Case</FieldLabel>
                <Select value={caseSel} onValueChange={setCaseSel}>
                  <SelectTrigger id="mon-case" className="w-full">
                    <SelectValue placeholder="Captures are added to this case" />
                  </SelectTrigger>
                  <SelectContent>
                    {cases.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        <span className="font-mono text-xs">{c.reference}</span> {c.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="mon-title">Title</FieldLabel>
              <Input id="mon-title" name="title" placeholder="Defaults to the page title" />
            </Field>
            {effectiveKind === "web" &&
              (advanced ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="mon-sel">Only watch part of the page</FieldLabel>
                    <Input id="mon-sel" name="selector" className="font-mono" placeholder="e.g. main, #content, article.post" />
                    <FieldDescription>Tags, #ids, .classes or [attribute=value], comma separated. Empty watches all visible text.</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="mon-ignore">Ignore text matching</FieldLabel>
                    <Textarea id="mon-ignore" name="ignore" rows={2} className="font-mono text-xs" placeholder={"Views: \\d+\none regular expression per line"} />
                    <FieldDescription>Relative times (&ldquo;3 minutes ago&rdquo;) and clock times are always ignored.</FieldDescription>
                  </Field>
                </>
              ) : (
                <Button type="button" variant="link" className="h-auto justify-start p-0 text-xs" onClick={() => setAdvanced(true)}>
                  <SettingsIcon className="size-3.5" /> Watch part of the page or ignore noisy text
                </Button>
              ))}
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={busy || !url || !caseSel}>
              {busy && <Loader2Icon className="animate-spin" />}
              Start monitoring
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** "Monitor this" on an exhibit: watches the same URL, captures continue the exhibit's series. */
export function MonitorThisButton({ evidenceId, existing }: { evidenceId: string; existing?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  if (existing) {
    return (
      <Button variant="outline" asChild>
        <Link href={`/monitors/${existing}`}>
          <RadarIcon /> Monitored
        </Link>
      </Button>
    )
  }
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const m = await send<Monitor>("POST", "/api/monitors", { evidence_id: evidenceId, interval_seconds: 6 * 3600 })
          toast.success("Monitoring started", { description: "Checked every 6 hours; change it on the monitor page." })
          router.push(`/monitors/${m.id}`)
        } catch (e) {
          toast.error((e as Error).message)
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? <Loader2Icon className="animate-spin" /> : <RadarIcon />} Monitor this
    </Button>
  )
}

// ---- controls on the monitor page ----

export function MonitorControls({ monitor }: { monitor: Monitor }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmStop, setConfirmStop] = useState(false)

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key)
    try {
      await fn()
      toast.success(done)
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  if (monitor.status === "stopped") return null
  const patch = (body: object) => send("PATCH", `/api/monitors/${monitor.id}`, body)
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        disabled={!!busy || monitor.status !== "active"}
        onClick={() =>
          run(
            "check",
            async () => {
              await send("POST", `/api/monitors/${monitor.id}/check`)
              // The collector needs a moment; pull the result in shortly.
              setTimeout(() => send("POST", "/api/collector/sync").then(() => router.refresh()).catch(() => {}), 45000)
            },
            "Check requested. The result appears here within a minute or two.",
          )
        }
      >
        {busy === "check" ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />} Check now
      </Button>
      {monitor.status === "active" ? (
        <Button variant="outline" disabled={!!busy} onClick={() => run("pause", () => patch({ status: "paused" }), "Monitor paused")}>
          <PauseIcon /> Pause
        </Button>
      ) : (
        <Button variant="outline" disabled={!!busy} onClick={() => run("resume", () => patch({ status: "active" }), "Monitor resumed")}>
          <PlayIcon /> Resume
        </Button>
      )}
      <MonitorSettingsDialog monitor={monitor} />
      <Dialog open={confirmStop} onOpenChange={setConfirmStop}>
        <DialogTrigger asChild>
          <Button variant="outline" disabled={!!busy}>
            <SquareIcon /> Stop
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Stop this monitor?</DialogTitle>
            <DialogDescription>
              The collector stops checking. Every check and capture so far stays in the case and the chain of custody. A stopped monitor
              cannot be restarted; create a new one to watch again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmStop(false)
                run("stop", () => patch({ status: "stopped" }), "Monitor stopped")
              }}
            >
              Stop monitoring
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function MonitorSettingsDialog({ monitor }: { monitor: Monitor }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [interval, setInterval] = useState(String(monitor.interval_seconds))
  const intervals = INTERVALS.some((i) => i.value === monitor.interval_seconds)
    ? INTERVALS
    : [...INTERVALS, { value: monitor.interval_seconds, label: `Every ${Math.round(monitor.interval_seconds / 60)} minutes` }]

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    try {
      await send("PATCH", `/api/monitors/${monitor.id}`, {
        title: f.get("title"),
        interval_seconds: Number(interval),
        ...(monitor.kind === "web" ? { selector: f.get("selector") ?? "", ignore_patterns: String(f.get("ignore") ?? "").split("\n") } : {}),
      })
      toast.success("Monitor updated")
      setOpen(false)
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <SettingsIcon /> Settings
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit} className="grid gap-6">
          <DialogHeader>
            <DialogTitle>Monitor settings</DialogTitle>
            <DialogDescription>Changing what is watched starts a new baseline: the next check is captured as a fresh starting point.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ms-title">Title</FieldLabel>
              <Input id="ms-title" name="title" defaultValue={monitor.title} />
            </Field>
            <Field>
              <FieldLabel htmlFor="ms-interval">Check</FieldLabel>
              <Select value={interval} onValueChange={setInterval}>
                <SelectTrigger id="ms-interval" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {intervals.map((i) => (
                    <SelectItem key={i.value} value={String(i.value)}>
                      {i.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {monitor.kind === "web" && (
              <>
                <Field>
                  <FieldLabel htmlFor="ms-sel">Only watch part of the page</FieldLabel>
                  <Input id="ms-sel" name="selector" className="font-mono" defaultValue={monitor.selector} placeholder="e.g. main, #content" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ms-ignore">Ignore text matching</FieldLabel>
                  <Textarea id="ms-ignore" name="ignore" rows={3} className="font-mono text-xs" defaultValue={monitor.ignore_patterns.join("\n")} />
                  <FieldDescription>One regular expression per line.</FieldDescription>
                </Field>
              </>
            )}
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---- alerts ----

const ALERT_TONE: Record<MonitorAlert["kind"], string> = {
  baseline: OUTCOME.baseline.dot,
  changed: OUTCOME.changed.dot,
  removed: OUTCOME.removed.dot,
  restored: OUTCOME.restored.dot,
  unreachable: OUTCOME.error.dot,
  blocked: OUTCOME.inconclusive.dot,
}

export function AlertsInbox({ alerts, title = "Alerts", showMonitor = true, monitorId }: { alerts: MonitorAlert[]; title?: string; showMonitor?: boolean; monitorId?: string }) {
  const router = useRouter()
  const unread = alerts.filter((a) => !a.read_at).length
  async function mark(body: object) {
    try {
      await send("POST", "/api/monitor-alerts/read", body)
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellIcon className="size-4" /> {title}
          {unread > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">{unread} new</span>}
        </CardTitle>
        <CardDescription>Changes, removals and problems found by the collector.</CardDescription>
        {unread > 0 && (
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => mark(monitorId ? { monitor_id: monitorId } : { all: true })}>
              <CheckCheckIcon /> Mark all read
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {alerts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No alerts yet.</p>
        ) : (
          <ul className="divide-y">
            {alerts.map((a) => (
              <li key={a.id} className={cn("flex gap-3 py-3 first:pt-0 last:pb-0", a.read_at && "opacity-60")}>
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", ALERT_TONE[a.kind] ?? "bg-muted")} />
                <div className="min-w-0 flex-1">
                  {showMonitor && (
                    <Link href={`/monitors/${a.monitor_id}`} className="block truncate text-sm font-medium hover:underline">
                      {a.monitor_title || a.monitor_url}
                    </Link>
                  )}
                  <p className="text-sm">{a.summary}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {a.case_reference} · {formatUTC(a.created_at)}
                    {a.evidence_id && (
                      <>
                        {" · "}
                        <Link href={`/evidence/${a.evidence_id}`} className="text-primary hover:underline">
                          Open {a.exhibit}
                        </Link>
                        {a.kind === "changed" && (
                          <>
                            {" · "}
                            <Link href={`/evidence/${a.evidence_id}#snapshots`} className="text-primary hover:underline">
                              Compare
                            </Link>
                          </>
                        )}
                      </>
                    )}
                  </p>
                </div>
                {!a.read_at && (
                  <Button variant="ghost" size="icon" className="size-7 shrink-0" title="Mark read" onClick={() => mark({ ids: [a.id] })}>
                    <CheckCheckIcon className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

// ---- collector (Settings) ----

export function CollectorCard({ status }: { status: CollectorStatus }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmUnpair, setConfirmUnpair] = useState(false)

  async function pair(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy("pair")
    try {
      await send("POST", "/api/collector/pair", { endpoint: f.get("endpoint"), code: f.get("code"), name: f.get("name") })
      toast.success("Collector paired", { description: "Keys are stored in the vault; the connection is pinned to this collector." })
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function act(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key)
    try {
      await fn()
      toast.success(done)
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ServerIcon className="size-4" /> Collector
        </CardTitle>
        <CardDescription>
          A Lumen Collector runs monitors around the clock on a server, so checks come from its IP address, not yours. Evidence stays here:
          captures are sealed for this Lumen and deleted from the collector once stored in your vault.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!status.paired ? (
          <form onSubmit={pair} className="flex flex-col gap-4">
            <ol className="ml-4 list-decimal space-y-1 text-sm text-muted-foreground">
              <li>
                On the server: <code className="rounded bg-muted px-1 py-0.5 text-xs">docker compose -f collector.yml up -d --build</code>
              </li>
              <li>
                Show its code: <code className="rounded bg-muted px-1 py-0.5 text-xs">docker compose -f collector.yml exec collector lumen-collector pairing-code</code>
              </li>
              <li>Enter the address and code below.</li>
            </ol>
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
                <Field>
                  <FieldLabel htmlFor="col-endpoint">Collector address</FieldLabel>
                  <Input id="col-endpoint" name="endpoint" required placeholder="https://collector.example:9443" className="font-mono" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="col-code">Pairing code</FieldLabel>
                  <Input id="col-code" name="code" required placeholder="XXXX-XXXX-XXXX-XXXX" className="font-mono uppercase" autoComplete="off" />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="col-name">Name this Lumen</FieldLabel>
                <Input id="col-name" name="name" placeholder="e.g. Investigation laptop" />
                <FieldDescription>Shown on the collector. The pairing code proves both sides are who they claim; it works once.</FieldDescription>
              </Field>
            </FieldGroup>
            <Button type="submit" className="self-start" disabled={busy === "pair"}>
              {busy === "pair" && <Loader2Icon className="animate-spin" />}
              Pair collector
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <ShieldCheckIcon className={cn("mt-0.5 size-4 shrink-0", status.remote ? "text-emerald-600 dark:text-emerald-400" : "text-amber-500")} />
              <div className="min-w-0 text-sm">
                <div className="font-medium">
                  {status.collector_name} <span className="font-mono text-xs text-muted-foreground">{status.collector_id}</span>
                </div>
                <div className="font-mono text-xs break-all text-muted-foreground">{status.endpoint}</div>
                {status.remote ? (
                  <div className="mt-1 text-xs text-muted-foreground">
                    Online · {status.remote.monitors} monitors · {status.remote.pending} checks waiting · {formatBytes(status.remote.staged_bytes)} staged ·
                    proxy {status.remote.proxy ? "on" : "off"}
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">Unreachable: {status.remote_error}</div>
                )}
              </div>
            </div>
            <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-1.5 text-xs">
              <dt className="text-muted-foreground">Paired</dt>
              <dd>{formatUTC(status.paired_at)}</dd>
              <dt className="text-muted-foreground">Last sync</dt>
              <dd>
                {status.last_sync_at ? `${formatUTC(status.last_sync_at)} (${timeAgo(status.last_sync_at)})` : "not yet"}
                {status.last_sync_error && <span className="block text-destructive">{status.last_sync_error}</span>}
              </dd>
              <dt className="text-muted-foreground">Certificate</dt>
              <dd className="font-mono" title={status.certificate_sha256}>
                {shortHash(status.certificate_sha256, 24)}
              </dd>
              <dt className="text-muted-foreground">Signing key</dt>
              <dd className="font-mono" title={status.ed25519_pub}>
                {shortHash(status.ed25519_pub, 24)}
              </dd>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={!!busy} onClick={() => act("sync", () => send("POST", "/api/collector/sync"), "Synced")}>
                {busy === "sync" ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />} Sync now
              </Button>
              <Dialog open={confirmUnpair} onOpenChange={setConfirmUnpair}>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={!!busy}>
                    <UnplugIcon /> Unpair
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>Unpair this collector?</DialogTitle>
                    <DialogDescription>
                      The collector forgets this Lumen, its monitors and any captures not yet synced. Your monitors and evidence here are kept, and
                      are sent to the next collector you pair.
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">Cancel</Button>
                    </DialogClose>
                    <Button
                      variant="destructive"
                      onClick={() => {
                        setConfirmUnpair(false)
                        act("unpair", () => send("DELETE", "/api/collector"), "Collector unpaired")
                      }}
                    >
                      Unpair
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** Asks for permission to show browser notifications while Lumen is open in the background. */
export function NotificationToggle() {
  // The server cannot know the browser's permission; read it only on the client.
  const browserPerm = useSyncExternalStore(
    () => () => {},
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    () => "unsupported" as const,
  )
  const [asked, setPerm] = useState<NotificationPermission | null>(null)
  const perm = asked ?? browserPerm
  if (perm === "unsupported" || perm === "granted") return null
  return (
    <Button
      variant="outline"
      disabled={perm === "denied"}
      title={perm === "denied" ? "Notifications are blocked in this browser's site settings" : undefined}
      onClick={async () => setPerm(await Notification.requestPermission())}
    >
      <BellIcon /> {perm === "denied" ? "Notifications blocked" : "Notify me in this browser"}
    </Button>
  )
}
