CREATE TABLE workspace_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE stories (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id),
  preset_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  identity TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('candidate', 'approved', 'declined')),
  idea TEXT NOT NULL CHECK (json_valid(idea)),
  caption TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL CHECK (json_valid(media)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (brand_id, preset_id, identity)
) STRICT;

CREATE INDEX stories_by_brand ON stories(brand_id, updated_at DESC);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL REFERENCES stories(id),
  identity TEXT NOT NULL,
  evidence TEXT NOT NULL CHECK (json_valid(evidence)),
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  checksum TEXT,
  perceptual_hash TEXT,
  bytes BLOB,
  created_at TEXT NOT NULL,
  UNIQUE (story_id, identity)
) STRICT;

CREATE TABLE publication_receipts (
  story_id TEXT PRIMARY KEY REFERENCES stories(id),
  attempt_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('preparing', 'sending', 'unknown', 'rejected', 'verified')),
  revision INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  provider_id TEXT,
  media_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(media_ids)),
  message TEXT NOT NULL,
  checked_at TEXT NOT NULL
) STRICT;

CREATE TABLE preference_events (
  id INTEGER PRIMARY KEY,
  story_id TEXT NOT NULL REFERENCES stories(id),
  brand_id TEXT NOT NULL REFERENCES brands(id),
  event TEXT NOT NULL CHECK (event IN ('approve', 'decline', 'edit')),
  at TEXT NOT NULL
) STRICT;
