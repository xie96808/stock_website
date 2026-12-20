-- One gift per seat per match, independent of the short-lived animation.
CREATE TABLE pvp_gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES pvp_matches(id),
  sender_id INTEGER NOT NULL REFERENCES users(id),
  recipient_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('leaf','tomato','fish','flower','coffee','pipe')),
  cost INTEGER NOT NULL CHECK (cost >= 0),
  credit INTEGER NOT NULL CHECK (credit BETWEEN 0 AND cost),
  day TEXT NOT NULL,
  created_ms INTEGER NOT NULL,
  CHECK (sender_id <> recipient_id),
  UNIQUE (match_id, sender_id)
);
CREATE INDEX pvp_gifts_sent ON pvp_gifts(sender_id, day) WHERE cost > 0;
CREATE INDEX pvp_gifts_received ON pvp_gifts(recipient_id, day) WHERE cost > 0;
CREATE INDEX pvp_gifts_inbox ON pvp_gifts(recipient_id, id);
