import type { CaseStatus, IntegrityStatus, Priority } from "./types"

export function formatBytes(n: number): string {
  if (!n) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const v = n / 1024 ** i
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

const pad = (n: number) => String(n).padStart(2, "0")

/** Forensic timestamps are always shown in UTC so they read the same everywhere. */
export function formatUTC(iso: string | null | undefined, withSeconds = false): string {
  if (!iso) return "—"
  const d = new Date(iso)
  const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  return `${base}${withSeconds ? `:${pad(d.getUTCSeconds())}` : ""} UTC`
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

export function shortHash(h: string, n = 12): string {
  return h ? `${h.slice(0, n)}…` : ""
}

export const STATUSES: { value: CaseStatus; label: string; description: string }[] = [
  { value: "intake", label: "Intake", description: "Case opened, scope being defined" },
  { value: "active", label: "Active", description: "Evidence is being collected" },
  { value: "review", label: "Review", description: "Findings under review" },
  { value: "closed", label: "Closed", description: "Investigation concluded" },
  { value: "archived", label: "Archived", description: "Retained, read-only" },
]

export const STATUS_STYLE: Record<CaseStatus, string> = {
  intake: "bg-neutral-100 text-neutral-700 border-transparent dark:bg-neutral-800 dark:text-neutral-300",
  active: "bg-emerald-100 text-emerald-800 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  review: "bg-amber-100 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  closed: "bg-neutral-900 text-white border-transparent dark:bg-white dark:text-neutral-900",
  archived: "bg-transparent text-neutral-500 border-neutral-300 dark:border-neutral-700 dark:text-neutral-400",
}

export const PRIORITY_STYLE: Record<Priority, string> = {
  low: "text-muted-foreground",
  medium: "text-foreground",
  high: "text-orange-600 dark:text-orange-400",
  critical: "text-red-600 dark:text-red-400",
}

export const INTEGRITY_LABEL: Record<IntegrityStatus, string> = {
  verified: "Verified",
  unverified: "Not yet verified",
  failed: "Integrity failed",
}

export const ACTION_LABEL: Record<string, string> = {
  "case.opened": "Case opened",
  "case.updated": "Case details updated",
  "case.status_changed": "Status changed",
  "case.note_added": "Note added",
  "graph.entity_added": "Graph entity added",
  "graph.entity_updated": "Graph entity updated",
  "graph.entity_removed": "Graph entity removed",
  "graph.link_added": "Graph link added",
  "graph.link_updated": "Graph link relabelled",
  "graph.link_removed": "Graph link removed",
  "graph.type_added": "Graph type created",
  "graph.type_removed": "Graph type deleted",
  "case.exported": "Case exported",
  "evidence.registered": "Evidence registered",
  "evidence.captured": "Web page captured",
  "evidence.recaptured": "Web page captured again",
  "evidence.ai_summarized": "AI summary generated",
  "evidence.breach_checked": "Checked for breaches",
  "integration.connected": "Integration connected",
  "integration.disconnected": "Integration disconnected",
  "ai.key_set": "Melious API key set",
  "ai.key_removed": "Melious API key removed",
  "evidence.collected": "Captured by collector",
  "monitor.created": "Monitor created",
  "monitor.updated": "Monitor changed",
  "monitor.alert": "Monitor alert",
  "collector.paired": "Collector paired",
  "collector.unpaired": "Collector unpaired",
  "evidence.metadata_updated": "Evidence details updated",
  "evidence.integrity_verified": "Integrity verified",
  "evidence.integrity_failed": "Integrity check failed",
  "evidence.upload_rejected": "Upload rejected: hash mismatch",
  "artifact.viewed": "Artifact viewed",
  "artifact.downloaded": "Artifact downloaded",
  "artifact.metadata_extracted": "File metadata extracted",
  "settings.updated": "Settings updated",
  "vault.unlocked": "Vault unlocked",
  "vault.locked": "Vault locked",
  "vault.key_added": "Security key registered",
  "vault.key_removed": "Security key removed",
  "vault.recovery_code_created": "Recovery code created",
  "vault.recovery_code_replaced": "Recovery code replaced",
  "vault.master_key_replaced": "Master key replaced",
}

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action
}

export function statusLabel(s: CaseStatus): string {
  return STATUSES.find((x) => x.value === s)?.label ?? s
}

export function roleLabel(role: string): string {
  return (
    { original: "Original", screenshot: "Screenshot", html: "Rendered HTML", mhtml: "MHTML archive", dns: "DNS records", metadata: "Capture metadata",
      collection: "Collector record (signed)", extracted: "Extracted page data", embedded: "Embedded page data", http: "HTTP response" }[
      role
    ] ?? role
  )
}
