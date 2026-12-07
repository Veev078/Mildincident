CREATE TABLE purged_stories (
  story_id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id),
  preset_id TEXT NOT NULL,
  subject_keys TEXT NOT NULL CHECK (json_valid(subject_keys)),
  receipt TEXT CHECK (json_valid(receipt)),
  feedback TEXT CHECK (json_valid(feedback)),
  purged_at TEXT NOT NULL
) STRICT;

CREATE INDEX purged_stories_by_brand ON purged_stories(brand_id);
