-- Link analysis: the investigator's map of how evidence and entities relate.
-- This is interpretation, not evidence, so rows may change and be removed.
-- Every change to a node or a link is still written to the chain of custody;
-- only moving a node on the canvas is not.
CREATE TABLE graph_nodes (
    id          uuid PRIMARY KEY,
    case_id     uuid NOT NULL REFERENCES cases (id),
    -- Set for an evidence node, NULL for an entity the investigator added.
    evidence_id uuid UNIQUE REFERENCES evidence (id),
    kind        text NOT NULL
                CHECK (kind IN ('evidence', 'person', 'account', 'organization', 'domain',
                                'email', 'phone', 'location', 'other')),
    label       text NOT NULL DEFAULT '',
    notes       text NOT NULL DEFAULT '',
    x           double precision NOT NULL DEFAULT 0,
    y           double precision NOT NULL DEFAULT 0,
    -- Evidence cannot be deleted, so taking it off the canvas hides it.
    hidden      boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'evidence') = (evidence_id IS NOT NULL))
);
CREATE INDEX graph_nodes_case_idx ON graph_nodes (case_id);

CREATE TABLE graph_links (
    id         uuid PRIMARY KEY,
    case_id    uuid NOT NULL REFERENCES cases (id),
    source_id  uuid NOT NULL REFERENCES graph_nodes (id) ON DELETE CASCADE,
    target_id  uuid NOT NULL REFERENCES graph_nodes (id) ON DELETE CASCADE,
    label      text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (source_id <> target_id),
    UNIQUE (source_id, target_id)
);
CREATE INDEX graph_links_case_idx ON graph_links (case_id);
