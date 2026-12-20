import type { Monitor, MonitorOutcome } from "@/lib/types"

export const OUTCOME: Record<MonitorOutcome, { label: string; dot: string; chip: string }> = {
  baseline: { label: "First capture", dot: "bg-sky-500", chip: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  unchanged: { label: "Unchanged", dot: "bg-emerald-500", chip: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  changed: { label: "Changed", dot: "bg-amber-500", chip: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  removed: { label: "Removed", dot: "bg-red-500", chip: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300" },
  restored: { label: "Back online", dot: "bg-violet-500", chip: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  inconclusive: { label: "Inconclusive", dot: "bg-zinc-400", chip: "border-zinc-400/40 bg-zinc-400/10 text-zinc-600 dark:text-zinc-300" },
  error: { label: "Error", dot: "bg-zinc-600 dark:bg-zinc-300", chip: "border-zinc-500/40 bg-zinc-500/10 text-zinc-700 dark:text-zinc-200" },
}

export const INTERVALS = [
  { value: 900, label: "Every 15 minutes" },
  { value: 3600, label: "Every hour" },
  { value: 6 * 3600, label: "Every 6 hours" },
  { value: 24 * 3600, label: "Every day" },
  { value: 7 * 24 * 3600, label: "Every week" },
]

export function intervalLabel(s: number): string {
  const known = INTERVALS.find((i) => i.value === s)
  if (known) return known.label
  if (s % 3600 === 0) return `Every ${s / 3600} hours`
  return `Every ${Math.round(s / 60)} minutes`
}

/** What the monitor's chip says: the current state, refined by the last outcome. */
export function monitorStatus(m: Monitor): { label: string; chip: string } {
  if (m.status === "paused") return { label: "Paused", chip: OUTCOME.inconclusive.chip }
  if (m.status === "stopped") return { label: "Stopped", chip: OUTCOME.inconclusive.chip }
  if (m.state === "removed") return { label: "Removed", chip: OUTCOME.removed.chip }
  if (!m.last_outcome) return { label: m.pending_push ? "Waiting for collector" : "Waiting for first check", chip: OUTCOME.baseline.chip }
  if (m.last_outcome === "unchanged" && m.last_change_at) return { label: "Changed earlier", chip: OUTCOME.changed.chip }
  return { label: OUTCOME[m.last_outcome].label, chip: OUTCOME[m.last_outcome].chip }
}

export function timeAgo(iso: string | null): string {
  if (!iso) return "never"
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}
