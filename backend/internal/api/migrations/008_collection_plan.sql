-- Collection plan fields. The plan's ID, date and tags are the exhibit number,
-- acquired_at and tags; the rest is stored here.
--
-- Until now "source" held the address of a web capture. From here on "source"
-- names who or what the information came from and "url" holds the address.
-- Existing sources stay exactly as they were registered.
ALTER TABLE evidence
    ADD COLUMN task               text NOT NULL DEFAULT '',
    ADD COLUMN url                text NOT NULL DEFAULT '',
    ADD COLUMN key_info           text NOT NULL DEFAULT '',
    -- Admiralty code: reliability of the source and credibility of the
    -- information, judged separately. Empty means not rated yet, which is not
    -- the same as F or 6 ("cannot be judged").
    ADD COLUMN source_reliability text NOT NULL DEFAULT ''
               CHECK (source_reliability IN ('', 'A', 'B', 'C', 'D', 'E', 'F')),
    ADD COLUMN info_credibility   text NOT NULL DEFAULT ''
               CHECK (info_credibility IN ('', '1', '2', '3', '4', '5', '6'));

UPDATE evidence SET url = source WHERE source ~* '^https?://\S+$';

-- A generated column's expression cannot be changed in place.
ALTER TABLE evidence DROP COLUMN search;
ALTER TABLE evidence ADD COLUMN search tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', title || ' ' || description || ' ' || source || ' ' || lumen_join(tags)
        || ' ' || task || ' ' || url || ' ' || key_info)
) STORED;
CREATE INDEX evidence_search_idx ON evidence USING gin (search);
