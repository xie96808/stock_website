CREATE TABLE mini_games (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  request_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('king','day')),
  price INTEGER NOT NULL CHECK(price>0),
  phase TEXT NOT NULL CHECK(phase IN ('pick','reveal','story','done')),
  revision INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL,
  score INTEGER,
  ending INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id,request_key)
);
CREATE UNIQUE INDEX mini_games_active ON mini_games(user_id,kind) WHERE phase!='done';
CREATE INDEX mini_games_records ON mini_games(user_id,kind,score,ending);
CREATE UNIQUE INDEX mini_games_entry_once ON jiu_coin_ledger(user_id,ref_id) WHERE reason='mini_game_entry';
