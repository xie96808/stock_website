-- The existing (user_id, created_at) index only serves individual wallet lookups.
CREATE INDEX IF NOT EXISTS idx_jiu_coin_ledger_created ON jiu_coin_ledger(created_at);
