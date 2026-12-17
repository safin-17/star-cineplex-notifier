CREATE TABLE IF NOT EXISTS date_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  movie_id TEXT NOT NULL,
  movie_title TEXT NOT NULL,
  target_date TEXT NOT NULL,
  last_alerted_show_ids TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(chat_id, movie_id, target_date)
);

CREATE INDEX IF NOT EXISTS idx_date_alerts_active_date
  ON date_alerts(is_active, target_date);
