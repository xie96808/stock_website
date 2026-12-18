-- Intraday 1v1 rides the existing PvP tables. Daily matches stay mode='daily'.
-- Bot 「做T机器神」 is renamed in place so already-seeded databases pick up the new name.
PRAGMA foreign_keys = ON;

ALTER TABLE pvp_challenges ADD COLUMN mode TEXT NOT NULL DEFAULT 'daily'
  CHECK (mode IN ('daily', 'intraday'));

ALTER TABLE pvp_matches ADD COLUMN mode TEXT NOT NULL DEFAULT 'daily'
  CHECK (mode IN ('daily', 'intraday'));

ALTER TABLE pvp_share_links ADD COLUMN mode TEXT NOT NULL DEFAULT 'daily'
  CHECK (mode IN ('daily', 'intraday'));

CREATE INDEX IF NOT EXISTS idx_pvp_matches_mode_status
  ON pvp_matches(mode, status);

CREATE TABLE IF NOT EXISTS pvp_intraday_trades (
  match_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  bar_index INTEGER NOT NULL CHECK (bar_index BETWEEN 0 AND 237),
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  price_cents INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('player', 'bot')),
  command_key TEXT,
  payload_hash TEXT,
  locked_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, user_id, seq),
  FOREIGN KEY (match_id, user_id) REFERENCES pvp_match_players(match_id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pvp_intraday_trades_command
  ON pvp_intraday_trades(match_id, user_id, command_key) WHERE command_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pvp_intraday_trades_bar
  ON pvp_intraday_trades(match_id, bar_index);

UPDATE users
SET nickname = '杭州小韭菜'
WHERE username_normalized = '__pvp_bot_1' AND is_bot = 1;
