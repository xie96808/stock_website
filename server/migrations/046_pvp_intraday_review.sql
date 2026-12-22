-- 046: 分时对战「深度复盘」按玩家+对局解锁。同一玩家同一局只能扣一次。
-- 韭币走 jiu_coin_ledger（reason 'pvp_intraday_review_purchase'，负 delta，ref_id = match id）。
-- 双方各自解锁，互不影响；不改对局结算、入场费与榜单。
CREATE TABLE IF NOT EXISTS pvp_intraday_reviews (
  match_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (match_id, user_id),
  FOREIGN KEY (match_id, user_id) REFERENCES pvp_match_players(match_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_pvp_intraday_reviews_user ON pvp_intraday_reviews(user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jiu_coin_ledger_pvp_intraday_review_once
  ON jiu_coin_ledger(user_id, ref_id) WHERE reason = 'pvp_intraday_review_purchase';
