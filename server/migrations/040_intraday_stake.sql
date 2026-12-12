-- 韭币局（分时）: stake is escrowed on create and paid back on settle.
-- No game_sessions row (it must not block an in-progress daily game, and it is not a leaderboard entry).
-- Coins move once per session: one escrow, at most one payout.

CREATE TABLE intraday_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  code TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  stock_name TEXT NOT NULL,
  prev_close_cents INTEGER NOT NULL,
  stake INTEGER NOT NULL CHECK (stake > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'forfeited')),
  trades_json TEXT,
  return_ppm INTEGER,
  profit INTEGER,
  fee INTEGER,
  payout INTEGER,
  created_ms INTEGER NOT NULL,
  settled_at TEXT,
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX idx_intraday_sessions_user ON intraday_sessions(user_id, status);

CREATE UNIQUE INDEX idx_jiu_coin_ledger_intraday_escrow_once
  ON jiu_coin_ledger(ref_id) WHERE reason = 'intraday_escrow';
CREATE UNIQUE INDEX idx_jiu_coin_ledger_intraday_payout_once
  ON jiu_coin_ledger(ref_id) WHERE reason = 'intraday_payout';
