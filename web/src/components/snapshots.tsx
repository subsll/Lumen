"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CameraIcon, GitCompareArrowsIcon, Loader2Icon } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { send } from "@/lib/client"
import { formatUTC, shortHash } from "@/lib/format"
import { artifactByRole, changesSince, timeBetween } from "@/lib/snapshots"
import type { Evidence } from "@/lib/types"
import { cn } from "@/lib/utils"

function Change({ label, changed }: { label: string; changed: boolean }) {
  return (
    <span
      className={cn(
        "rounded-sm border px-1.5 py-0.5 text-[11px]",
        changed ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300" : "text-muted-foreground",
      )}
    >
      {label} {changed ? "changed" : "same"}
    </span>
  )
}

/** Captures the page again as a new snapshot in this series. */
export function RecaptureButton({ evidenceId, disabled }: { evidenceId: string; disabled?: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    const id = toast.loading("Capturing the page again in an isolated browser…", { description: "This usually takes 5–30 seconds." })
    try {
      const ev = await send<Evidence>("POST", `/api/evidence/${evidenceId}/recapture`)
      toast.success(`${ev.exhibit_ref} captured`, { id, description: `New snapshot sealed at ${formatUTC(ev.acquired_at, true)}` })
      router.push(`/evidence/${ev.id}`)
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message, { id })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="outline" onClick={run} disabled={busy || disabled}>
      {busy ? <Loader2Icon className="animate-spin" /> : <CameraIcon />}
      Capture again
    </Button>
  )
}

/** Every capture of this page, with what changed each time, and a way to compare any two. */
export function SnapshotsCard({ items, currentId }: { items: Evidence[]; currentId: string }) {
  const router = useRouter()
  const idx = items.findIndex((s) => s.id === currentId)
  // Preselect this snapshot and the one before it (or after it, for the first).
  const other = items[idx > 0 ? idx - 1 : idx + 1]
  const [selected, setSelected] = useState<string[]>(other ? [other.id, currentId] : [currentId])

  function toggle(id: string) {
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-2)))
  }

  function compare() {
    const [a, b] = [...selected].sort((x, y) => items.findIndex((s) => s.id === x) - items.findIndex((s) => s.id === y))
    router.push(`/evidence/${currentId}/compare?a=${a}&b=${b}`)
  }

  return (
    <Card id="snapshots" className="scroll-mt-6">
      <CardHeader>
        <CardTitle>Snapshots</CardTitle>
        <CardDescription>
          {items.length === 1
            ? "Capture the page again to preserve how it looks now. Each snapshot is its own sealed exhibit."
            : `${items.length} captures of this page. Select two to compare them.`}
        </CardDescription>
        <CardAction className="flex flex-wrap gap-2">
          <RecaptureButton evidenceId={currentId} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ol className="flex flex-col gap-2">
          {items.map((s, i) => {
            const changes = i > 0 ? changesSince(items[i - 1], s) : null
            const shot = artifactByRole(s, "screenshot")
            const checked = selected.includes(s.id)
            return (
              <li key={s.id} className={cn("rounded-lg border p-3", s.id === currentId && "border-primary/40 bg-primary/5")}>
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Select snapshot ${i + 1} to compare`}
                    checked={checked}
                    onChange={() => toggle(s.id)}
                    className="mt-1 size-4 accent-primary"
                    disabled={items.length < 2}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">Snapshot {i + 1}</span>
                      <Link href={`/evidence/${s.id}`} className="font-mono text-xs text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground">
                        {s.exhibit_ref}
                      </Link>
                      {s.id === currentId && <Badge variant="secondary">Viewing</Badge>}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      <time dateTime={s.acquired_at}>{formatUTC(s.acquired_at, true)}</time>
                      {i > 0 && <> · {timeBetween(items[i - 1].acquired_at, s.acquired_at)} after snapshot {i}</>}
                    </div>
                    {shot && (
                      <div className="mt-1 font-mono text-[11px] text-muted-foreground" title={shot.sha256}>
                        screenshot SHA-256 {shortHash(shot.sha256, 16)}
                      </div>
                    )}
                    {changes && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Change label="Screenshot" changed={changes.screenshot} />
                        <Change label="HTML" changed={changes.html} />
                        <Change label="DNS" changed={changes.dns} />
                        <Change label="Network" changed={changes.network} />
                      </div>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
        {items.length > 1 && (
          <Button onClick={compare} disabled={selected.length !== 2} className="self-start">
            <GitCompareArrowsIcon />
            Compare selected
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
