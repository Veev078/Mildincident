CREATE TABLE editorial_presets (
  brand_id TEXT NOT NULL REFERENCES brands(id),
  id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  profile TEXT NOT NULL CHECK (json_valid(profile)),
  PRIMARY KEY (brand_id, id)
) STRICT;

ALTER TABLE stories ADD COLUMN preset_snapshot TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(preset_snapshot));
ALTER TABLE stories ADD COLUMN creative TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(creative));
