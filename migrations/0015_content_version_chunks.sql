CREATE TABLE IF NOT EXISTS content_version_chunks (
  revision INTEGER NOT NULL REFERENCES content_versions(revision) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (revision, part)
);
