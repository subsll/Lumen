-- Node types an investigator defines, such as "Vehicle" or "Crypto wallet".
-- They are shared by all cases. A type cannot be deleted while a node uses it.
CREATE TABLE graph_types (
    id         uuid PRIMARY KEY,
    name       text NOT NULL,
    icon       text NOT NULL,
    color      text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX graph_types_name_idx ON graph_types (lower(name));

ALTER TABLE graph_nodes
    ADD COLUMN type_id uuid REFERENCES graph_types (id),
    DROP CONSTRAINT graph_nodes_kind_check,
    ADD CONSTRAINT graph_nodes_kind_check
        CHECK (kind IN ('evidence', 'person', 'account', 'organization', 'domain',
                        'email', 'phone', 'location', 'other', 'custom')),
    ADD CONSTRAINT graph_nodes_type_check CHECK ((kind = 'custom') = (type_id IS NOT NULL));
CREATE INDEX graph_nodes_type_idx ON graph_nodes (type_id);
