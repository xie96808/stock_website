CREATE TABLE game_favorites (
  user_id INTEGER NOT NULL REFERENCES users(id),
  source TEXT NOT NULL CHECK(source IN ('day','intraday','pvp')),
  game_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(user_id,source,game_id)
) WITHOUT ROWID;
-- Pin the minutes of settled games so a rotating quote pack cannot change a replay.
ALTER TABLE intraday_sessions ADD COLUMN archive_bars TEXT;
