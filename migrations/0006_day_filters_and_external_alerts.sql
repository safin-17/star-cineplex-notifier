ALTER TABLE subscribers ADD COLUMN alert_disabled_dates TEXT NOT NULL DEFAULT '[]';
ALTER TABLE subscribers ADD COLUMN alert_allowed_dates TEXT NOT NULL DEFAULT '[]';

-- Retire previous priority date_alerts rows
DELETE FROM date_alerts;
