-- Integrations: outside data sources queried with the investigator's own API
-- key. The key is encrypted in the vault like any evidence blob; only its vault
-- address and a short hint are kept here.
CREATE TABLE integrations (
    provider   text PRIMARY KEY,
    key_sha256 char(64) NOT NULL,
    key_hint   text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Every breach check is kept, append-only. The matching records are personal
-- data, so they are encrypted in the vault; passwords and password hashes are
-- left out of them altogether.
CREATE TABLE breach_checks (
    id            uuid PRIMARY KEY,
    evidence_id   uuid NOT NULL REFERENCES evidence (id),
    provider      text NOT NULL,
    selector_type text NOT NULL CHECK (selector_type IN ('email', 'domain')),
    selector      text NOT NULL,
    -- Records the provider reports, and how many of them were read.
    total         integer NOT NULL,
    records_read  integer NOT NULL,
    -- Different addresses at the domain among the records read (domains only).
    accounts      integer NOT NULL DEFAULT 0,
    sources       jsonb NOT NULL,
    -- Vault address of the records, empty when there are none.
    records_sha256 text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX breach_checks_evidence_idx ON breach_checks (evidence_id, created_at);
CREATE TRIGGER breach_checks_immutable BEFORE UPDATE OR DELETE ON breach_checks
    FOR EACH ROW EXECUTE FUNCTION lumen_forbid_mutation();
