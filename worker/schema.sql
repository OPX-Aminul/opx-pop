-- GhorCam D1 schema (Worker নিজেই প্রথম রিকোয়েস্টে টেবিল বানিয়ে নেয়,
-- এই ফাইলটা শুধু দরকার হলে ম্যানুয়ালি চালানোর জন্য)

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- photo | video | audio
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL DEFAULT 0,
  camera TEXT,                     -- front | back
  r2_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,              -- photo | video | audio
  camera TEXT,
  duration INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,            -- pending | running | done | failed | cancelled
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  label TEXT,
  info TEXT,
  last_seen INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS media_created ON media (created_at DESC);
CREATE INDEX IF NOT EXISTS commands_status ON commands (status, created_at);
