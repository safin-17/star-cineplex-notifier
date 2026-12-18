ALTER TABLE subscribers ADD COLUMN alert_email TEXT;
ALTER TABLE subscribers ADD COLUMN whatsapp_phone TEXT;
ALTER TABLE subscribers ADD COLUMN whatsapp_apikey TEXT;
ALTER TABLE subscribers ADD COLUMN high_alert_dates TEXT NOT NULL DEFAULT '[]';
ALTER TABLE subscribers ADD COLUMN high_alert_movie_ids TEXT NOT NULL DEFAULT '[]';
