-- 分时做 T 监控。
-- 开局和扣费写在同一事务里。结算等这一局在网页里走完后上报，服务端按成交重算。
-- 不回补上线前只留在韭币账本里的扣费，也不编造结算。不写入 game_sessions，不进龙虎榜。

CREATE TABLE IF NOT EXISTS intraday_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  ref_id TEXT NOT NULL UNIQUE,
  cost INTEGER NOT NULL CHECK (cost > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled')),
  started_at TEXT NOT NULL,
  settled_at TEXT,
  stock_code TEXT,
  trade_date TEXT,
  prev_close_cents INTEGER,
  close_cents INTEGER,
  start_cents INTEGER,
  end_cents INTEGER,
  hold_end_cents INTEGER,
  trade_count INTEGER,
  buy_count INTEGER,
  sell_count INTEGER,
  t_return_bps INTEGER,
  hold_return_bps INTEGER,
  alpha_bps INTEGER,
  payload_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_intraday_sessions_started
  ON intraday_sessions(started_at);
