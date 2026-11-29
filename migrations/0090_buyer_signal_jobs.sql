CREATE TABLE IF NOT EXISTS buyer_signal_jobs (company_id TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
