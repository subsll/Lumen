-- Lumen Collector state. Evidence never lives here: captures are sealed for the
-- paired Lumen and deleted once Lumen has confirmed it stored them.
CREATE TABLE identity (
    id                int PRIMARY KEY CHECK (id = 1),
    collector_id      text NOT NULL,
    name              text NOT NULL,
    ed25519_priv      bytea NOT NULL,
    tls_cert          text NOT NULL,
    tls_key           text NOT NULL,
    pairing_code      text,
    lumen_name        text,
    lumen_cert_sha256 text,
    lumen_x25519_pub  bytea,
    paired_at         timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE monitors (
    id               uuid PRIMARY KEY,
    kind             text NOT NULL CHECK (kind IN ('web', 'file')),
    url              text NOT NULL,
    interval_seconds integer NOT NULL CHECK (interval_seconds >= 300),
    selector         text NOT NULL DEFAULT '',
    ignore_patterns  text[] NOT NULL DEFAULT '{}',
    paused           boolean NOT NULL DEFAULT false,
    next_check_at    timestamptz NOT NULL DEFAULT now(),
    last_check_at    timestamptz,
    last_outcome     text,
    last_sha256      text,
    last_text        text,
    last_validators  jsonb,
    failures         integer NOT NULL DEFAULT 0,
    updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staged (
    id         uuid PRIMARY KEY,
    sealed     bytea NOT NULL,
    sha256     char(64) NOT NULL,
    size       bigint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE checks (
    seq        bigserial PRIMARY KEY,
    id         uuid NOT NULL UNIQUE,
    monitor_id uuid NOT NULL,
    payload    bytea NOT NULL,
    signature  bytea NOT NULL,
    staged_id  uuid,
    acked_at   timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checks_pending_idx ON checks (seq) WHERE acked_at IS NULL;
