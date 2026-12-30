-- Breaches found by breach checks appear on the case graph: one node per leaked
-- source, however many exhibits led to it. Which exhibits those are follows from
-- breach_checks, so only the node's place on the canvas is kept here.
ALTER TABLE graph_nodes
    DROP CONSTRAINT graph_nodes_kind_check,
    ADD CONSTRAINT graph_nodes_kind_check
        CHECK (kind IN ('evidence', 'breach', 'person', 'account', 'organization', 'domain',
                        'email', 'phone', 'location', 'other', 'custom'));
CREATE UNIQUE INDEX graph_nodes_breach_idx ON graph_nodes (case_id, md5(label)) WHERE kind = 'breach';
