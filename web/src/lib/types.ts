export type CaseStatus = "intake" | "active" | "review" | "closed" | "archived"
export type Priority = "low" | "medium" | "high" | "critical"
export type IntegrityStatus = "unverified" | "verified" | "failed"

export interface Case {
  id: string
  reference: string
  title: string
  description: string
  status: CaseStatus
  priority: Priority
  tags: string[]
  created_at: string
  updated_at: string
  evidence_count: number
  total_bytes: number
}

export interface Artifact {
  id: string
  evidence_id: string
  role: string
  filename: string
  mime_type: string
  size_bytes: number
  sha256: string
  sha1: string
  md5: string
  client_sha256: string | null
  created_at: string
}

export interface Evidence {
  id: string
  case_id: string
  case_reference: string
  case_title: string
  number: number
  exhibit_ref: string
  kind: "file" | "web_capture"
  title: string
  description: string
  /** Collection plan task this exhibit answers. */
  task: string
  /** Who or what the information came from. Older exhibits may hold the address here. */
  source: string
  url: string
  key_info: string
  /** Admiralty code, A–F, or "" when not rated. */
  source_reliability: string
  /** Admiralty code, 1–6, or "" when not rated. */
  info_credibility: string
  /** Both halves together, e.g. "B2", or "" when not rated. */
  rating: string
  acquisition_method: string
  acquired_at: string
  location: string
  tags: string[]
  integrity_status: IntegrityStatus
  last_verified_at: string | null
  created_at: string
  total_bytes: number
  primary_sha256: string
  primary_mime: string
  primary_artifact_id: string | null
  artifact_count: number
  /** First capture of the series this re-capture belongs to. */
  snapshot_of: string | null
  /** Number of captures in the series (1 for anything that was not captured again). */
  snapshot_count: number
  artifacts?: Artifact[]
  capture?: CaptureSummary | null
}

export interface CustodyEvent {
  seq: number
  id: string
  case_id: string | null
  evidence_id: string | null
  action: string
  actor: string
  details: Record<string, unknown>
  occurred_at: string
  prev_hash: string
  hash: string
  case_reference: string | null
  exhibit_ref: string | null
  evidence_title: string | null
}

export interface Note {
  id: string
  body: string
  created_at: string
}

export interface ChainResult {
  valid: boolean
  checked: number
  broken_at?: number
  reason?: string
  head_seq: number
  head_hash: string
  verified_at: string
}

export interface Dashboard {
  cases_by_status: Record<CaseStatus, number>
  total_cases: number
  total_evidence: number
  total_bytes: number
  integrity: Record<IntegrityStatus, number>
  recent_activity: CustodyEvent[]
  chain_head: { seq: number; hash: string }
  open_cases: Case[]
}

export interface AiStatus {
  provider: "melious"
  /** A Melious API key is stored (encrypted in the vault). The key itself is never sent to the browser. */
  configured: boolean
  key_hint: string
  key_updated_at?: string
  model: string
}

/** A connected integration. Its API key stays in the vault and is never sent to the browser. */
export interface Integration {
  provider: string
  key_hint: string
  updated_at: string
}

export interface IntegrationAccount {
  search_access: boolean
  search_credits: number
}

export interface Selector {
  type: "email" | "domain"
  value: string
}

export interface BreachCheck {
  id: string
  evidence_id: string
  provider: string
  selector_type: Selector["type"]
  selector: string
  /** Records the provider reports, and how many of them were read. */
  total: number
  records_read: number
  /** Different addresses at the domain (domains only). */
  accounts: number
  sources: { name: string; records: number; exposed: string[] }[]
  /** Empty when no records are kept for this check. */
  records_sha256: string
  created_at: string
}

export interface BreachRecord {
  source: string
  fields: Record<string, string[]>
  /** Data the record holds that Lumen does not keep, such as "password". */
  withheld?: string[]
}

export interface AiModel {
  id: string
  owned_by: string
  context_length?: number
  vision: boolean
  reasoning: boolean
  input_eur_per_million?: number
  output_eur_per_million?: number
}

export interface AiSummary {
  id: string
  evidence_id: string
  provider: string
  model: string
  summary: string
  input_sha256: string
  input_chars: number
  prompt_tokens: number
  completion_tokens: number
  created_at: string
}

export interface SnapshotSeries {
  root_id: string
  /** Every capture in the series, oldest first, with artifacts and capture details. */
  items: Evidence[]
}

export interface Settings {
  investigator_name: string
  organization: string
  case_prefix: string
  version: string
}

export interface SearchResults {
  cases: Case[]
  evidence: Evidence[]
}

export interface Paged<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}

export interface CasePage extends Paged<Case> {
  counts: Record<CaseStatus, number>
  all: number
}

export interface DnsRecord {
  name: string
  type: string
  ttl: number
  value: string
}

export interface DnsQuery {
  name: string
  type: string
  rcode: string
  records: DnsRecord[]
  error?: string
}

export interface CaptureSummary {
  requested_url: string
  final_url: string
  title: string
  started_at: string
  completed_at: string
  browser: string
  user_agent: string
  viewport: string
  redirects: { url: string; status: number; location: string }[]
  http: {
    status: number
    status_text: string
    protocol: string
    remote_ip: string
    remote_port: number
    mime_type: string
    headers: Record<string, string>
  } | null
  tls: {
    protocol: string
    cipher: string
    key_exchange: string
    subject_name: string
    issuer: string
    sans: string[]
    valid_from: string
    valid_to: string
  } | null
  dns: {
    resolver: string
    queried_at: string
    hosts: string[]
    registered_domains: string[]
    queries: DnsQuery[]
  } | null
}

export interface VaultKey {
  id: string
  type: "webauthn" | "recovery"
  label: string
  credential_id?: string
  rp_id?: string
  salt?: string
  created_at: string
  last_used_at?: string | null
}

export interface VaultStatus {
  /** A security key is registered: the vault starts locked and needs a session. */
  protected: boolean
  sealed: boolean
  /** This browser may use Lumen (always true while unprotected). */
  authenticated: boolean
  /** LUMEN_MASTER_KEY is still configured on the vault. */
  env_key_present: boolean
  /** The master key was replaced but not every file is re-encrypted yet. */
  rotation_pending: boolean
  idle_timeout_seconds: number
  keys: VaultKey[]
}

/** A node type the investigator defined. */
export interface GraphType {
  id: string
  name: string
  icon: string
  color: string
}

export interface GraphNode {
  id: string
  evidence_id: string | null
  /** "evidence", "breach", a built-in kind, or the id of a custom type. */
  kind: string
  label: string
  notes: string
  x: number
  y: number
  hidden: boolean
  exhibit_ref?: string
  evidence_kind?: "file" | "web_capture"
  source?: string
  integrity_status?: IntegrityStatus
  breach?: GraphBreach
}

/** A leaked source, and the breach checks in this case that matched it. */
export interface GraphBreach {
  exposed: string[]
  checks: {
    check_id: string
    evidence_id: string
    exhibit_ref: string
    selector: string
    records: number
    /** The records themselves were kept and can be shown. */
    has_records: boolean
    checked_at: string
  }[]
}

export interface GraphLink {
  id: string
  source_id: string
  target_id: string
  label: string
  /** Follows from a breach check, so it cannot be edited. */
  derived?: boolean
}

export interface CaseGraph {
  nodes: GraphNode[]
  links: GraphLink[]
  types: GraphType[]
  /** Smaller breaches that did not get a node. */
  breaches_omitted: number
}

export type MonitorOutcome = "baseline" | "unchanged" | "changed" | "removed" | "restored" | "inconclusive" | "error"

export interface CollectorRemote {
  collector_id: string
  name: string
  version: string
  monitors: number
  pending: number
  staged_bytes: number
  now: string
  proxy: boolean
}

export type CollectorStatus =
  | { paired: false }
  | {
      paired: true
      name: string
      endpoint: string
      collector_id: string
      collector_name: string
      paired_at: string
      last_sync_at: string | null
      last_sync_error: string
      certificate_sha256: string
      ed25519_pub: string
      remote?: CollectorRemote
      remote_error?: string
    }

export interface Monitor {
  id: string
  case_id: string
  case_reference: string
  case_title: string
  evidence_root: string | null
  root_exhibit: string | null
  kind: "web" | "file"
  url: string
  title: string
  interval_seconds: number
  selector: string
  ignore_patterns: string[]
  status: "active" | "paused" | "stopped"
  pending_push: boolean
  state: "pending" | "online" | "removed"
  last_outcome: MonitorOutcome | null
  last_reason: string
  check_count: number
  capture_count: number
  unread_alerts: number
  last_check_at: string | null
  last_change_at: string | null
  created_at: string
  recent: MonitorOutcome[]
}

export interface MonitorCheck {
  id: string
  checked_at: string
  outcome: MonitorOutcome
  http_status: number
  final_url: string
  title: string
  content_sha256: string
  lines_added: number
  lines_removed: number
  reason: string
  evidence_id: string | null
  exhibit: string | null
  received_at: string
}

export interface MonitorAlert {
  id: string
  monitor_id: string
  monitor_title: string
  monitor_url: string
  case_reference: string
  check_id: string | null
  kind: "baseline" | "changed" | "removed" | "restored" | "unreachable" | "blocked"
  summary: string
  evidence_id: string | null
  exhibit: string | null
  created_at: string
  read_at: string | null
}
