-- v2 Feature Pack: Movie info, Watchlist, Format/Time/Budget Filters, and Show Watches

ALTER TABLE movies ADD COLUMN synopsis_en TEXT NOT NULL DEFAULT '';
ALTER TABLE movies ADD COLUMN trailer_url TEXT;
ALTER TABLE movies ADD COLUMN certificate TEXT NOT NULL DEFAULT '';

ALTER TABLE subscribers ADD COLUMN watchlist_movie_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE subscribers ADD COLUMN watchlist_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscribers ADD COLUMN preferred_format TEXT NOT NULL DEFAULT 'all';
ALTER TABLE subscribers ADD COLUMN preferred_time_slot TEXT NOT NULL DEFAULT 'all';
ALTER TABLE subscribers ADD COLUMN weekend_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscribers ADD COLUMN max_price_bdt INTEGER;

CREATE TABLE IF NOT EXISTS show_watches (
  chat_id TEXT NOT NULL,
  show_id TEXT NOT NULL,
  low_seat_threshold INTEGER NOT NULL DEFAULT 20,
  last_alerted_state TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, show_id)
);

CREATE INDEX IF NOT EXISTS idx_show_watches_show_id ON show_watches(show_id);
