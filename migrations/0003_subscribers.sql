CREATE TABLE IF NOT EXISTS subscribers (
  chat_id TEXT PRIMARY KEY,
  chat_type TEXT NOT NULL DEFAULT 'private',
  title TEXT NOT NULL DEFAULT '',
  preferred_branch_ids TEXT NOT NULL DEFAULT '[]',
  preferred_seat_count INTEGER NOT NULL DEFAULT 2,
  notify_coming_soon INTEGER NOT NULL DEFAULT 1,
  notify_new_showtime INTEGER NOT NULL DEFAULT 1,
  notify_reopened INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscribers_active ON subscribers(is_active);
