-- Monitoring through a paired Lumen Collector. The collector runs the checks;
-- Lumen keeps the definitions, every signed check record, and ingests captures
-- into the vault as evidence.

CREATE TABLE collector_link (
    id                 int PRIMARY KEY CHECK (id = 1),
    name               text NOT NULL,
    endpoint           text NOT NULL,
    collector_id       text NOT NULL,
    collector_name     text NOT NULL,
    ed25519_pub        bytea NOT NULL,
    server_cert_sha256 text NOT NULL,
    client_cert_sha256 text NOT NULL,
    secret_sha256      char(64) NOT NULL, -- vault blob: client certificate, key and X25519 private key
    x25519_pub         bytea NOT NULL,
    paired_at          timestamptz NOT NULL DEFAULT now(),
    last_sync_at       timestamptz,
    last_sync_error    text NOT NULL DEFAULT '',
    last_seq           bigint NOT NULL DEFAULT 0
);

CREATE TABLE monitors (
    id               uuid PRIMARY KEY,
    case_id          uuid NOT NULL REFERENCES cases (id),
    evidence_root    uuid REFERENCES evidence (id),
    kind             text NOT NULL CHECK (kind IN ('web', 'file')),
    url              text NOT NULL,
    title            text NOT NULL DEFAULT '',
    interval_seconds integer NOT NULL CHECK (interval_seconds >= 300),
    selector         text NOT NULL DEFAULT '',
    ignore_patterns  text[] NOT NULL DEFAULT '{}',
    status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'stopped')),
    pending_push     boolean NOT NULL DEFAULT true,
    state            text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'online', 'removed')),
    last_outcome     text,
    last_reason      text NOT NULL DEFAULT '',
    problem_streak   integer NOT NULL DEFAULT 0,
    check_count      integer NOT NULL DEFAULT 0,
    last_check_at    timestamptz,
    last_change_at   timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX monitors_case_idx ON monitors (case_id);

-- Every check exactly as the collector signed it. Append-only.
CREATE TABLE monitor_checks (
    id             uuid PRIMARY KEY,
    monitor_id     uuid NOT NULL REFERENCES monitors (id),
    seq            bigint NOT NULL,
    checked_at     timestamptz NOT NULL,
    outcome        text NOT NULL,
    http_status    integer NOT NULL DEFAULT 0,
    final_url      text NOT NULL DEFAULT '',
    title          text NOT NULL DEFAULT '',
    content_sha256 text NOT NULL DEFAULT '',
    lines_added    integer NOT NULL DEFAULT 0,
    lines_removed  integer NOT NULL DEFAULT 0,
    reason         text NOT NULL DEFAULT '',
    payload        bytea NOT NULL,
    signature      bytea NOT NULL,
    evidence_id    uuid REFERENCES evidence (id),
    received_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX monitor_checks_monitor_idx ON monitor_checks (monitor_id, checked_at DESC);
CREATE TRIGGER monitor_checks_immutable BEFORE UPDATE OR DELETE ON monitor_checks
    FOR EACH ROW EXECUTE FUNCTION lumen_forbid_mutation();

CREATE TABLE monitor_alerts (
    id          uuid PRIMARY KEY,
    monitor_id  uuid NOT NULL REFERENCES monitors (id),
    check_id    uuid REFERENCES monitor_checks (id),
    kind        text NOT NULL,
    summary     text NOT NULL,
    evidence_id uuid REFERENCES evidence (id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    read_at     timestamptz
);
CREATE INDEX monitor_alerts_unread_idx ON monitor_alerts (created_at DESC) WHERE read_at IS NULL;
