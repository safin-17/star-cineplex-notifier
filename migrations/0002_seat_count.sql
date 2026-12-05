-- Add preferred side-by-side seat count setting (default 2)
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('preferred_seat_count', '2', '1970-01-01T00:00:00.000Z');
