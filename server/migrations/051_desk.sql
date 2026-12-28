CREATE TABLE desk_loadouts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  choices TEXT NOT NULL,
  revision INTEGER NOT NULL
);
CREATE TABLE desk_ownership (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(user_id,item)
);
CREATE UNIQUE INDEX desk_charge_once ON jiu_coin_ledger(user_id,ref_id) WHERE reason='desk_purchase';
