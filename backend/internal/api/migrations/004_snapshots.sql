-- Repeat captures of the same page. Every snapshot is its own exhibit (hashed,
-- timestamped, sealed); snapshot_of points at the first capture of the series.
ALTER TABLE evidence ADD COLUMN snapshot_of uuid REFERENCES evidence (id);
CREATE INDEX evidence_snapshot_idx ON evidence (snapshot_of);
