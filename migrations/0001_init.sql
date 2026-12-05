-- Star Cineplex Smart Ticket Release Notifier - Initial D1 Schema

CREATE TABLE IF NOT EXISTS venues (
  id TEXT PRIMARY KEY,
  short_code TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_bn TEXT NOT NULL,
  slug TEXT NOT NULL,
  city_name TEXT NOT NULL,
  address_en TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS movies (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_bn TEXT NOT NULL,
  poster_url TEXT,
  release_date TEXT,
  local_release_date TEXT,
  bd_release_mode TEXT,
  release_classification TEXT NOT NULL DEFAULT 'Unset',
  language TEXT NOT NULL DEFAULT '',
  genres_json TEXT NOT NULL DEFAULT '[]',
  duration INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  was_ever_bookable INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shows (
  id TEXT PRIMARY KEY,
  movie_id TEXT NOT NULL,
  venue_id TEXT NOT NULL,
  show_date TEXT NOT NULL,
  show_time TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT '2D',
  language TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT '',
  sales_channel TEXT NOT NULL DEFAULT '',
  total_seats INTEGER NOT NULL DEFAULT 0,
  available_seats INTEGER NOT NULL DEFAULT 0,
  online_seats INTEGER NOT NULL DEFAULT 0,
  cutoff_minutes INTEGER NOT NULL DEFAULT 60,
  min_price_bdt INTEGER,
  max_price_bdt INTEGER,
  is_bookable INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_bookable_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_shows_movie_id ON shows(movie_id);
CREATE INDEX IF NOT EXISTS idx_shows_venue_id ON shows(venue_id);
CREATE INDEX IF NOT EXISTS idx_shows_show_date ON shows(show_date);
CREATE INDEX IF NOT EXISTS idx_shows_is_bookable ON shows(is_bookable);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  movie_id TEXT NOT NULL,
  movie_title TEXT NOT NULL,
  venue_ids_json TEXT NOT NULL DEFAULT '[]',
  show_ids_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL,
  booking_url TEXT NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at);

CREATE TABLE IF NOT EXISTS check_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  status TEXT NOT NULL,
  movies_count INTEGER NOT NULL DEFAULT 0,
  shows_count INTEGER NOT NULL DEFAULT 0,
  bookable_shows_count INTEGER NOT NULL DEFAULT 0,
  events_detected INTEGER NOT NULL DEFAULT 0,
  notifications_sent INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_check_runs_started_at ON check_runs(started_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('enabled', 'true', '1970-01-01T00:00:00.000Z'),
  ('interval_minutes', '5', '1970-01-01T00:00:00.000Z'),
  ('preferred_branch_ids', '[]', '1970-01-01T00:00:00.000Z'),
  ('notify_coming_soon', 'true', '1970-01-01T00:00:00.000Z'),
  ('notify_new_showtime', 'true', '1970-01-01T00:00:00.000Z'),
  ('notify_reopened', 'true', '1970-01-01T00:00:00.000Z'),
  ('is_seeded', 'false', '1970-01-01T00:00:00.000Z'),
  ('last_successful_check_at', '', '1970-01-01T00:00:00.000Z'),
  ('last_detected_update_at', '', '1970-01-01T00:00:00.000Z'),
  ('last_venues_sync_at', '', '1970-01-01T00:00:00.000Z'),
  ('visibility_horizon_days', '2', '1970-01-01T00:00:00.000Z'),
  ('consecutive_errors', '0', '1970-01-01T00:00:00.000Z');
