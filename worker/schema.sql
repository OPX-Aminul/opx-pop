-- GhorCam D1 schema.
-- Worker নিজেই প্রথম /api রিকোয়েস্টে সব টেবিল, কলাম আর ইনডেক্স বানিয়ে নেয়
-- (worker/src/index.js → ensureSchema)। এই ফাইলটা শুধু ম্যানুয়ালি
-- `npm run db:init` চালানোর জন্য, কিন্তু সেটাও নিরাপদ — IF NOT EXISTS।

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                          -- photo | video | audio
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL DEFAULT 0,
  camera TEXT,                                 -- front | back
  source TEXT,                                 -- phone_gallery | screenshot | ...
  name TEXT,
  thumb_key TEXT,
  device_media_id TEXT,
  file_status TEXT NOT NULL DEFAULT 'full',    -- full | thumb
  full_at INTEGER,
  r2_key TEXT,                                 -- থাম্বনেইল-ওনলি ফাইলে NULL থাকে
  device_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,                          -- photo | video | audio | wallpaper | screenshot | vibrate | contacts | calllog | speak | volume | send_media
  camera TEXT,
  duration INTEGER NOT NULL DEFAULT 0,
  payload TEXT,                                -- JSON (mediaId, key, level …)
  device_id TEXT,
  status TEXT NOT NULL,                        -- pending | running | done | failed | cancelled
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  label TEXT,
  info TEXT,                                   -- JSON (battery, model, android, rooted …)
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  package TEXT NOT NULL,
  app_label TEXT,
  title TEXT,
  body TEXT,
  posted_at INTEGER NOT NULL,
  device_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS media_created ON media (created_at DESC);
CREATE INDEX IF NOT EXISTS commands_status ON commands (status, created_at);
CREATE INDEX IF NOT EXISTS notifications_posted ON notifications (posted_at DESC);
CREATE INDEX IF NOT EXISTS media_device ON media (device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS commands_device ON commands (device_id, status, created_at);
CREATE INDEX IF NOT EXISTS notifications_device ON notifications (device_id, posted_at DESC);
