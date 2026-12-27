-- 股神的一天：选股批次由服务器保管。刷新不能重抽免费换一批，也不能选未发放的标的。
CREATE TABLE mini_day_pool (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  offered_json TEXT NOT NULL,
  seen_json TEXT NOT NULL,
  rerolls INTEGER NOT NULL DEFAULT 0 CHECK(rerolls >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
