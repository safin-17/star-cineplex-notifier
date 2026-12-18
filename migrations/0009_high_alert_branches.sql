-- Per-user High Alert branch selection (for Email / ntfy / WhatsApp High Alerts)
ALTER TABLE subscribers ADD COLUMN high_alert_branch_ids TEXT NOT NULL DEFAULT '[]';
