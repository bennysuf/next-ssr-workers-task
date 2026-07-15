-- Idempotent so the schema can be reapplied to local/remote D1 without erroring.
CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt TEXT NOT NULL,
    response TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Structured bank-statement extractions. `file_hash` is UNIQUE so a re-uploaded
-- file can be served from cache instead of reprocessed.
CREATE TABLE IF NOT EXISTS statements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_hash TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    model TEXT NOT NULL,
    bank_name TEXT,
    statement_period_start TEXT,
    statement_period_end TEXT,
    total_deposits TEXT,
    total_withdrawals TEXT,
    ending_balance TEXT,
    account_holder TEXT,
    raw_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
