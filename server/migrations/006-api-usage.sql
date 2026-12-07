CREATE TABLE api_usage (
  id TEXT PRIMARY KEY,
  operation TEXT NOT NULL,
  brand_id TEXT,
  preset_id TEXT,
  story_key TEXT,
  started_at TEXT NOT NULL,
  day TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  duration_ms INTEGER,
  outcome TEXT NOT NULL DEFAULT 'running',
  error_code TEXT,
  usage TEXT NOT NULL,
  known_micros INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 1,
  reserved_micros INTEGER NOT NULL DEFAULT 0,
  unconfirmed_micros INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX api_usage_day ON api_usage(day);
CREATE INDEX api_usage_running ON api_usage(updated_at) WHERE outcome='running';
CREATE INDEX api_usage_story ON api_usage(story_key, operation, started_at DESC) WHERE story_key IS NOT NULL;
