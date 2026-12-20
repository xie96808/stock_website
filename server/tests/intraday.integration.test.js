import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prepareTestEnv, startTestServer } from "./helpers.js";

const env = prepareTestEnv();
const dataDir = path.join(env.dir, "intraday");
fs.mkdirSync(path.join(dataDir, "b"), { recursive: true });
const bars = Array.from({ length: 238 }, () => [1000, 100]);
bars[10][0] = 1300;
bars[40][0] = 800;
bars[237][0] = 1100;
fs.writeFileSync(path.join(dataDir, "index.json"), JSON.stringify({
  version: 1,
  dates: ["2026-12-02"],
  barCount: 238,
  names: { "000001": "测试股份" },
  pool: [["000001", "2026-12-02", 1000]],
}));
fs.writeFileSync(path.join(dataDir, "b", "000001.json"), JSON.stringify({
  v: 1,
  days: { "2026-12-02": { prev: 1000, bars } },
}));
process.env.INTRADAY_DATA_DIR = dataDir;

const { openDb } = await import("../src/db/connection.js");
const { getJiuCoinBalance } = await import("../src/lib/jiuCoin.js");
const { config } = await import("../src/lib/config.js");
const { stakeSettlement } = await import("../../shared/stake.js");

const ctx = await startTestServer();
const { api, register, stop, jar } = ctx;

test.after(async () => {
  delete process.env.STOCKGAME_NOW_MS;
  await stop();
});

function clearJar() {
  for (const k of Object.keys(jar)) delete jar[k];
}

function ledger(userId, reason) {
  return openDb().prepare(
    `SELECT delta FROM jiu_coin_ledger WHERE user_id = ? AND reason = ? ORDER BY id`
  ).all(userId, reason);
}

function sessionRow(id) {
  return openDb().prepare(`SELECT * FROM intraday_sessions WHERE id = ?`).get(id);
}

function fund(userId, n = 50000) {
  openDb().prepare(`UPDATE users SET jiu_coin_balance = ? WHERE id = ?`).run(n, userId);
}

function charge(auth, key, stake = 1000) {
  return api("/api/v1/intraday/sessions", {
    method: "POST",
    csrf: auth.csrfToken,
    headers: { "Idempotency-Key": key },
    body: { stake },
  });
}

test("config exposes intradayMode", async () => {
  const cfg = await api("/api/v1/config");
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.data.features.intradayMode, true);
});

test("escrow is idempotent, settlement uses the T return, and a second settle does not pay again", async () => {
  const auth = await register(`idt${Date.now().toString(36)}`);
  fund(auth.user.id);
  const before = getJiuCoinBalance(auth.user.id);
  const key = `intraday-key-${Date.now()}`;
  const created = await charge(auth, key, 1000);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.data.stake, 1000);
  assert.equal(created.json.data.balance, before - 1000);
  assert.equal(created.json.data.code, "000001");
  assert.equal(created.json.data.name, undefined);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);
  assert.equal(ledger(auth.user.id, "intraday_escrow").length, 1);
  assert.equal(ledger(auth.user.id, "game_create").length, 0);
  const sessions = openDb().prepare(`SELECT COUNT(*) AS n FROM game_sessions WHERE user_id = ?`).get(auth.user.id);
  assert.equal(sessions.n, 0);

  const again = await charge(auth, key, 1000);
  assert.equal(again.status, 200);
  assert.equal(again.json.data.replay, true);
  assert.equal(again.json.data.id, created.json.data.id);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);

  const conflict = await charge(auth, key, 2000);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error.code, "IDEMPOTENCY_CONFLICT");

  const id = created.json.data.id;
  const held = await api(`/api/v1/intraday/sessions/${id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades: [], returnPpm: 1_000_000 },
  });
  assert.equal(held.status, 200, JSON.stringify(held.json));
  const expected = stakeSettlement(1000, 50_000);
  assert.equal(held.json.data.replay, false);
  assert.equal(held.json.data.returnPpm, 50_000);
  assert.equal(held.json.data.profit, expected.profit);
  assert.equal(held.json.data.fee, expected.fee);
  assert.equal(held.json.data.payout, expected.payout);
  assert.equal(held.json.data.payout, 1045);
  assert.equal(held.json.data.alpha, 0);
  assert.equal(held.json.data.name, "测试股份");
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000 + 1045);
  assert.equal(ledger(auth.user.id, "intraday_payout").length, 1);

  const replay = await api(`/api/v1/intraday/sessions/${id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades: [{ side: "sell", index: 10 }, { side: "buy", index: 40 }] },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.json.data.replay, true);
  assert.equal(replay.json.data.payout, 1045);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000 + 1045);
  assert.equal(ledger(auth.user.id, "intraday_payout").length, 1);

  const round = await charge(auth, `swing-${Date.now()}`, 1000);
  assert.equal(round.status, 201, JSON.stringify(round.json));
  const swung = await api(`/api/v1/intraday/sessions/${round.json.data.id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades: [{ side: "sell", index: 10 }, { side: "buy", index: 40 }] },
  });
  assert.equal(swung.status, 200, JSON.stringify(swung.json));
  const swingPay = stakeSettlement(1000, 300_000);
  assert.equal(swung.json.data.returnPpm, 300_000);
  assert.equal(swung.json.data.payout, swingPay.payout);
  assert.equal(swung.json.data.payout, 1270);
  assert.notEqual(swung.json.data.alpha, swung.json.data.tReturn);
});

test("leaving forfeits the escrow and a later settle cannot pay it", async () => {
  const auth = await register(`leave${Date.now().toString(36)}`);
  fund(auth.user.id);
  const before = getJiuCoinBalance(auth.user.id);
  const created = await charge(auth, `leave-${Date.now()}`, 1000);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const id = created.json.data.id;
  const left = await api(`/api/v1/intraday/sessions/${id}/forfeit`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: {},
  });
  assert.equal(left.status, 200, JSON.stringify(left.json));
  assert.equal(left.json.data.status, "forfeited");
  assert.equal(left.json.data.payout, 0);
  assert.equal(left.json.data.net, -1000);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);
  assert.equal(ledger(auth.user.id, "intraday_payout").length, 0);
  assert.equal(sessionRow(id).status, "forfeited");

  const again = await api(`/api/v1/intraday/sessions/${id}/forfeit`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: {},
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.data.replay, true);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);

  const late = await api(`/api/v1/intraday/sessions/${id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades: [] },
  });
  assert.equal(late.status, 409);
  assert.equal(late.json.error.code, "SESSION_CLOSED");
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);
});

test("an expired open session forfeits instead of paying", async () => {
  const auth = await register(`old${Date.now().toString(36)}`);
  fund(auth.user.id);
  const before = getJiuCoinBalance(auth.user.id);
  process.env.STOCKGAME_NOW_MS = String(Date.UTC(2026, 11, 12, 1, 0, 0));
  try {
    const created = await charge(auth, `old-${Date.now()}`, 1000);
    assert.equal(created.status, 201, JSON.stringify(created.json));
    process.env.STOCKGAME_NOW_MS = String(Date.UTC(2026, 11, 12, 1, 11, 0));
    const late = await api(`/api/v1/intraday/sessions/${created.json.data.id}/settle`, {
      method: "POST",
      csrf: auth.csrfToken,
      body: { trades: [] },
    });
    assert.equal(late.status, 409);
    assert.equal(late.json.error.code, "SESSION_EXPIRED");
    assert.equal(sessionRow(created.json.data.id).status, "forfeited");
    assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);
    assert.equal(ledger(auth.user.id, "intraday_payout").length, 0);
  } finally {
    delete process.env.STOCKGAME_NOW_MS;
  }
});

test("illegal trades do not settle, and only 200 times a leverage is a legal stake", async () => {
  const auth = await register(`bad${Date.now().toString(36)}`);
  fund(auth.user.id);
  const before = getJiuCoinBalance(auth.user.id);
  const low = await charge(auth, `low-${Date.now()}`, 9);
  assert.equal(low.status, 400);
  assert.equal(low.json.error.code, "INVALID_STAKE");
  const oldRange = await charge(auth, `old-${Date.now()}`, 500);
  assert.equal(oldRange.status, 400);
  assert.equal(oldRange.json.error.code, "INVALID_STAKE");
  const mismatch = await charge(auth, `mix-${Date.now()}`, 1000);
  // 5x is 1000; sending leverage 10 with stake 1000 must be rejected.
  const mixed = await api("/api/v1/intraday/sessions", {
    method: "POST",
    csrf: auth.csrfToken,
    headers: { "Idempotency-Key": `mixlev-${Date.now()}` },
    body: { stake: 1000, leverage: 10 },
  });
  assert.equal(mixed.status, 400);
  assert.equal(mixed.json.error.code, "INVALID_STAKE");
  assert.equal(mismatch.status, 201, JSON.stringify(mismatch.json));
  const created = mismatch;
  const rejected = await api(`/api/v1/intraday/sessions/${created.json.data.id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades: [{ side: "buy", index: 0 }, { side: "buy", index: 1 }] },
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.json.error.code, "INVALID_TRADES");
  assert.equal(sessionRow(created.json.data.id).status, "open");
  assert.equal(getJiuCoinBalance(auth.user.id), before - 1000);
  const ok = await api(`/api/v1/intraday/sessions/${created.json.data.id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades: [] },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(sessionRow(created.json.data.id).status, "settled");
});

test("insufficient funds, guests, and anonymous follow the existing coin rules", async () => {
  const auth = await register(`poor${Date.now().toString(36)}`);
  openDb().prepare(`UPDATE users SET jiu_coin_balance = 10 WHERE id = ?`).run(auth.user.id);
  const poor = await charge(auth, `poor-${Date.now()}`, 1000);
  assert.equal(poor.status, 402);
  assert.equal(poor.json.error.code, "INSUFFICIENT_FUNDS");
  assert.equal(getJiuCoinBalance(auth.user.id), 10);

  clearJar();
  const guest = await api("/api/v1/auth/guest", { method: "POST" });
  assert.equal(guest.status, 201, JSON.stringify(guest.json));
  const blocked = await api("/api/v1/intraday/sessions", {
    method: "POST",
    csrf: guest.json.data.csrfToken,
    headers: { "Idempotency-Key": `guest-${Date.now()}` },
    body: { stake: 10 },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, "GUEST_RESTRICTED");

  clearJar();
  const anon = await api("/api/v1/intraday/sessions", {
    method: "POST",
    headers: { "Idempotency-Key": `anon-${Date.now()}` },
    body: { stake: 10 },
  });
  assert.equal(anon.status, 401);
});

test("the flag hides new sessions without blocking one that already started", async () => {
  const auth = await register(`off${Date.now().toString(36)}`);
  fund(auth.user.id);
  const created = await charge(auth, `off-open-${Date.now()}`, 1000);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  config.intradayModeEnabled = false;
  try {
    const off = await charge(auth, `off-${Date.now()}`, 1000);
    assert.equal(off.status, 403);
    assert.equal(off.json.error.code, "FEATURE_DISABLED");
    const cfg = await api("/api/v1/config");
    assert.equal(cfg.json.data.features.intradayMode, false);
    const done = await api(`/api/v1/intraday/sessions/${created.json.data.id}/settle`, {
      method: "POST",
      csrf: auth.csrfToken,
      body: { trades: [] },
    });
    assert.equal(done.status, 200, JSON.stringify(done.json));
  } finally {
    config.intradayModeEnabled = true;
  }
});

test("intraday board uses net coins including losses, no open stakes or private seats", async () => {
  const auth = await register("net" + Date.now().toString(36));
  const db = openDb();
  const uid = auth.user.id;
  const url = "/api/v1/leaderboard?gameKind=intraday&metric=net";
  db.prepare("UPDATE users SET leaderboard_opt_in=1 WHERE id=?").run(uid);
  const insert = db.prepare(`INSERT INTO intraday_sessions
    (id,user_id,idempotency_key,code,trade_date,stock_name,prev_close_cents,stake,status,profit,payout,created_ms,settled_at)
    VALUES (?,?,?,'000001','2026-12-02','测试',1000,1000,?,?,?,?,datetime('now'))`);
  insert.run("a",uid,"a","settled",50,1045,1);
  insert.run("b",uid,"b","settled",-30,970,2);
  insert.run("c",uid,"c","open",null,null,3);
  let res = await api(url);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.data.myNet, 15);
  assert.equal(res.json.data.myGameCount, 2);
  assert.equal(res.json.data.myWinRate, 50);
  insert.run("d",uid,"d","forfeited",-1000,0,4);
  res = await api(url);
  assert.equal(res.json.data.myNet, -985);
  assert.equal(res.json.data.myDuelNet, undefined);
  assert.equal(res.json.data.myGameCount, 3);
  const row = res.json.data.top10.find(r => r.rank === res.json.data.myRank) || res.json.data.myEntry;
  assert.equal(row.netCoins, -985);
  assert.equal(row.user_id, undefined);
  assert.equal(row.returnPpm, undefined);
  db.prepare("UPDATE users SET leaderboard_opt_in=0 WHERE id=?").run(uid);
  const hidden = await api(url);
  assert.equal(hidden.json.data.myRank, null);
  assert.equal(hidden.json.data.total, res.json.data.total - 1);
  assert.equal(hidden.json.data.ineligibilityReason, "not_opted_in");
});
