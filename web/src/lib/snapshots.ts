import type { Artifact, CaptureSummary, Evidence } from "@/lib/types"

/** Artifacts compared between snapshots, in display order. */
export const COMPARED_ROLES = ["screenshot", "html", "mhtml", "dns", "metadata"] as const

export function artifactByRole(e: Evidence, role: string): Artifact | undefined {
  return e.artifacts?.find((a) => a.role === role)
}

/** DNS answers as comparable strings. TTLs are left out: they count down and say nothing about change. */
export function dnsRecords(c: CaptureSummary | null | undefined): string[] {
  const out = new Set<string>()
  for (const q of c?.dns?.queries ?? []) {
    for (const r of q.records) out.add(`${r.name.replace(/\.$/, "")} ${r.type} ${r.value}`)
  }
  return [...out].sort()
}

export interface SetDiff {
  added: string[]
  removed: string[]
  same: string[]
}

export function diffSets(a: string[], b: string[]): SetDiff {
  const sa = new Set(a)
  const sb = new Set(b)
  return {
    added: b.filter((x) => !sa.has(x)),
    removed: a.filter((x) => !sb.has(x)),
    same: a.filter((x) => sb.has(x)),
  }
}

export interface FieldRow {
  label: string
  a: string
  b: string
  changed: boolean
}

/** Network and page facts of two captures, side by side. */
export function compareFields(a: CaptureSummary | null | undefined, b: CaptureSummary | null | undefined): FieldRow[] {
  const header = (c: CaptureSummary | null | undefined, name: string) => {
    const h = c?.http?.headers ?? {}
    const key = Object.keys(h).find((k) => k.toLowerCase() === name)
    return key ? h[key] : ""
  }
  const redirects = (c: CaptureSummary | null | undefined) =>
    (c?.redirects ?? []).map((r) => `${r.status} ${r.url}`).join(" → ") || "None"
  const fields: [string, (c: CaptureSummary | null | undefined) => string][] = [
    ["Final URL", (c) => c?.final_url ?? ""],
    ["Page title", (c) => c?.title ?? ""],
    ["HTTP status", (c) => (c?.http ? `${c.http.status} ${c.http.status_text}`.trim() : "")],
    ["Server IP", (c) => (c?.http?.remote_ip ? `${c.http.remote_ip}:${c.http.remote_port}` : "")],
    ["Server", (c) => header(c, "server")],
    ["Last-Modified", (c) => header(c, "last-modified")],
    ["Content type", (c) => c?.http?.mime_type ?? ""],
    ["Redirects", redirects],
    ["TLS issuer", (c) => c?.tls?.issuer ?? ""],
    ["TLS subject", (c) => c?.tls?.subject_name ?? ""],
    ["TLS valid until", (c) => c?.tls?.valid_to ?? ""],
    ["TLS protocol", (c) => c?.tls?.protocol ?? ""],
    ["DNS records", (c) => String(dnsRecords(c).length)],
  ]
  return fields.map(([label, get]) => {
    const va = get(a) || "—"
    const vb = get(b) || "—"
    return { label, a: va, b: vb, changed: va !== vb }
  })
}

export interface SnapshotChanges {
  screenshot: boolean
  html: boolean
  dns: boolean
  network: boolean
}

/** What differs between a snapshot and the one before it, for the list of snapshots. */
export function changesSince(prev: Evidence, cur: Evidence): SnapshotChanges {
  const hash = (e: Evidence, role: string) => artifactByRole(e, role)?.sha256 ?? ""
  const dns = diffSets(dnsRecords(prev.capture), dnsRecords(cur.capture))
  const network = compareFields(prev.capture, cur.capture).some((f) => f.changed && f.label !== "DNS records" && f.label !== "Page title")
  return {
    screenshot: hash(prev, "screenshot") !== hash(cur, "screenshot"),
    html: hash(prev, "html") !== hash(cur, "html"),
    dns: dns.added.length + dns.removed.length > 0,
    network,
  }
}

/** Human time between two ISO timestamps, e.g. "3 days 4 h". */
export function timeBetween(from: string, to: string): string {
  let s = Math.abs(new Date(to).getTime() - new Date(from).getTime()) / 1000
  const d = Math.floor(s / 86400)
  s -= d * 86400
  const h = Math.floor(s / 3600)
  s -= h * 3600
  const m = Math.floor(s / 60)
  if (d) return `${d} ${d === 1 ? "day" : "days"}${h ? ` ${h} h` : ""}`
  if (h) return `${h} h${m ? ` ${m} min` : ""}`
  return m ? `${m} min` : `${Math.round(s)} s`
}
