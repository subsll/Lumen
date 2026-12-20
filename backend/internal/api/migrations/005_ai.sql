-- AI summaries (Melious). The API key itself is encrypted in the vault like any
-- evidence blob; only its vault address and a short hint are kept here.
CREATE TABLE ai_credentials (
    provider   text PRIMARY KEY,
    key_sha256 char(64) NOT NULL,
    key_hint   text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES ('ai_model', '') ON CONFLICT (key) DO NOTHING;

-- Every generated summary is kept, append-only, with exactly what was sent.
CREATE TABLE ai_summaries (
    id                uuid PRIMARY KEY,
    evidence_id       uuid NOT NULL REFERENCES evidence (id),
    provider          text NOT NULL,
    model             text NOT NULL,
    summary           text NOT NULL,
    input_sha256      char(64) NOT NULL,
    input_chars       integer NOT NULL,
    prompt_tokens     integer NOT NULL DEFAULT 0,
    completion_tokens integer NOT NULL DEFAULT 0,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_summaries_evidence_idx ON ai_summaries (evidence_id, created_at);
CREATE TRIGGER ai_summaries_immutable BEFORE UPDATE OR DELETE ON ai_summaries
    FOR EACH ROW EXECUTE FUNCTION lumen_forbid_mutation();
