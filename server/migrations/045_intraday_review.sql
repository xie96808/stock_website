-- 045: 分时局「深度复盘」按局解锁。同一 session 只能扣一次。
-- 韭币走 jiu_coin_ledger（reason 'intraday_review_purchase'，负 delta，ref_id = session id），
-- 不改 intraday_sessions.payout / stake，也不进入周净收益榜。
CREATE TABLE IF NOT EXISTS intraday_reviews (
  session_id TEXT NOT NULL PRIMARY KEY REFERENCES intraday_sessions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  price INTEGER NOT NULL CHECK (price >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_intraday_reviews_user ON intraday_reviews(user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jiu_coin_ledger_intraday_review_once
  ON jiu_coin_ledger(ref_id) WHERE reason = 'intraday_review_purchase';
