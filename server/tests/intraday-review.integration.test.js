import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readFileSync } from "node:fs";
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

const ctx = await startTestServer();
const { api, register, stop, jar } = ctx;

test.after(async () => {
  await stop();
});

function clearJar() {
  for (const k of Object.keys(jar)) delete jar[k];
}

async function login(auth) {
  clearJar();
  const res = await api("/api/v1/auth/login", {
    method: "POST",
    body: { username: auth.username, password: auth.password },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return { ...auth, csrfToken: res.json.data.csrfToken, user: res.json.data.user };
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

function settle(auth, id, trades) {
  return api(`/api/v1/intraday/sessions/${id}/settle`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: { trades },
  });
}

function unlock(auth, id) {
  return api(`/api/v1/intraday/sessions/${id}/review`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: {},
  });
}

function ledger(userId) {
  return openDb().prepare(
    `SELECT delta, ref_id FROM jiu_coin_ledger WHERE user_id = ? AND reason = 'intraday_review_purchase' ORDER BY id`
  ).all(userId);
}

async function settledSession(auth, trades = [{ side: "sell", index: 10 }]) {
  fund(auth.user.id);
  const created = await charge(auth, `rv-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const id = created.json.data.id;
  const done = await settle(auth, id, trades);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  return { id, settled: done.json.data };
}

test("unlock charges 20 once and a repeat call does not charge again", async () => {
  const auth = await register(`rv${Date.now().toString(36)}`);
  const { id, settled } = await settledSession(auth);
  const before = getJiuCoinBalance(auth.user.id);
  const rowBefore = openDb().prepare(`SELECT stake, payout, profit FROM intraday_sessions WHERE id = ?`).get(id);
  const first = await unlock(auth, id);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.data.unlocked, true);
  assert.equal(first.json.data.alreadyUnlocked, false);
  assert.equal(first.json.data.balance, before - 20);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);
  assert.equal(ledger(auth.user.id).length, 1);
  assert.equal(ledger(auth.user.id)[0].delta, -20);

  const again = await unlock(auth, id);
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.data.alreadyUnlocked, true);
  assert.equal(again.json.data.balance, before - 20);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);
  assert.equal(ledger(auth.user.id).length, 1);

  const rowAfter = openDb().prepare(`SELECT stake, payout, profit FROM intraday_sessions WHERE id = ?`).get(id);
  assert.deepEqual(rowAfter, rowBefore);
  assert.equal(settled.payout, rowAfter.payout);
});

test("insufficient funds returns 402 余额不足 and does not unlock", async () => {
  const auth = await register(`poor${Date.now().toString(36)}`);
  const { id } = await settledSession(auth);
  openDb().prepare(`UPDATE users SET jiu_coin_balance = 10 WHERE id = ?`).run(auth.user.id);
  const poor = await unlock(auth, id);
  assert.equal(poor.status, 402);
  assert.equal(poor.json.error.code, "INSUFFICIENT_FUNDS");
  assert.equal(poor.json.error.message, "余额不足");
  assert.equal(String(poor.json.error.message).includes("韭币"), false);
  assert.equal(getJiuCoinBalance(auth.user.id), 10);
  assert.equal(ledger(auth.user.id).length, 0);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM intraday_reviews WHERE session_id = ?`).get(id).n, 0);
});

test("rejects non-owner, unsettled, 0-trade, guest and anonymous", async () => {
  const owner = await register(`own${Date.now().toString(36)}`);
  const { id } = await settledSession(owner);

  const other = await register(`oth${Date.now().toString(36)}`);
  fund(other.user.id);
  const stolen = await unlock(other, id);
  assert.equal(stolen.status, 404);

  const ownerAgain = await login(owner);
  fund(ownerAgain.user.id);
  const open = await charge(ownerAgain, `open-${Date.now()}`);
  assert.equal(open.status, 201, JSON.stringify(open.json));
  const early = await unlock(ownerAgain, open.json.data.id);
  assert.equal(early.status, 409);
  assert.equal(early.json.error.code, "NOT_SETTLED");

  const emptyAuth = await register(`zero${Date.now().toString(36)}`);
  const empty = await settledSession(emptyAuth, []);
  const none = await unlock(emptyAuth, empty.id);
  assert.equal(none.status, 422);
  assert.equal(none.json.error.code, "NO_TRADES");

  clearJar();
  const guest = await api("/api/v1/auth/guest", { method: "POST" });
  assert.equal(guest.status, 201, JSON.stringify(guest.json));
  const blocked = await api(`/api/v1/intraday/sessions/${id}/review`, {
    method: "POST",
    csrf: guest.json.data.csrfToken,
    body: {},
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, "GUEST_RESTRICTED");

  clearJar();
  const anon = await api(`/api/v1/intraday/sessions/${id}/review`, { method: "POST", body: {} });
  assert.equal(anon.status, 401);
});

test("review purchase does not change the intraday board or WEEK_NET_REASONS", async () => {
  const src = readFileSync(new URL("../src/lib/coinBoard.js", import.meta.url), "utf8");
  assert.equal(src.includes("intraday_review_purchase"), false);

  const auth = await register(`bd${Date.now().toString(36)}`);
  openDb().prepare(`UPDATE users SET leaderboard_opt_in = 1 WHERE id = ?`).run(auth.user.id);
  const { id } = await settledSession(auth);
  const url = "/api/v1/leaderboard?gameKind=intraday&metric=net";
  const before = await api(url);
  assert.equal(before.status, 200, JSON.stringify(before.json));
  const unlocked = await unlock(auth, id);
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.json));
  const after = await api(url);
  assert.equal(after.json.data.myNet, before.json.data.myNet);
  assert.equal(after.json.data.myGameCount, before.json.data.myGameCount);
});

test("personal archive: owner-only, pinned replay, one payment, bookmarks and pagination", async () => {
  const auth = await register("history"+Date.now().toString(36));
  const {id, settled} = await settledSession(auth);
  const uid = auth.user.id;
  const path = "/api/v1/me/archive";
  const detail = "/api/v1/intraday/sessions/"+id;
  const favorite = (user,starred) => api(path+"/intraday/"+id+"/favorite",{method:"POST",csrf:user.csrfToken,body:{starred}});
  const before = getJiuCoinBalance(uid);
  const first = await api(path+"?tab=intraday");
  assert.equal(first.status,200,JSON.stringify(first.json));
  assert.equal(first.json.data.stats.net,settled.net);
  assert.equal(first.json.data.stats.count,1);
  assert.equal(first.json.data.stats.trades,1);
  assert.equal(first.json.data.items[0].owned,false);
  assert.equal((await api(detail)).json.data.unlocked,false);
  assert.equal(getJiuCoinBalance(uid),before);
  assert.equal((await favorite(auth,true)).status,200);
  assert.equal((await favorite(auth,true)).status,200);
  assert.equal((await api(path+"?filter=starred")).json.data.items.length,1);
  assert.equal((await unlock(auth,id)).status,200);
  assert.equal((await api(path+"?filter=owned")).json.data.items[0].gameId,id);
  const replay = await api(detail);
  assert.equal(replay.json.data.unlocked,true);
  assert.equal(replay.json.data.bars.length,238);
  assert.equal(replay.json.data.pos.trades[0].priceCents,1300);
  assert.equal(getJiuCoinBalance(uid),before-20);
  assert.equal(ledger(uid).length,1);
  const db = openDb();
  db.prepare("UPDATE intraday_sessions SET archive_bars=NULL WHERE id=?").run(id);
  assert.equal((await api(detail)).json.data.unlocked,true);
  assert.equal((await favorite(auth,false)).status,200);
  assert.equal((await api(path+"?filter=starred")).json.data.items.length,0);
  const insert = db.prepare(`INSERT INTO intraday_sessions
    (id,user_id,idempotency_key,code,trade_date,stock_name,prev_close_cents,stake,status,payout,created_ms,settled_at)
    VALUES (?,?,?,'000001','2026-12-02','测试',1000,100,'forfeited',0,0,datetime('now'))`);
  for (let i=0;i<22;i++) insert.run("page"+i,uid,"p"+i);
  const one=(await api(path)).json.data;
  const two=(await api(path+"?cursor="+one.nextCursor)).json.data;
  assert.equal(new Set([...one.items,...two.items].map(g=>g.gameId)).size,23);
  assert.equal(two.nextCursor,null);
  assert.equal((await api(path+"?cursor=bad")).status,400);
  const other = await register("other"+Date.now().toString(36));
  assert.equal((await api(detail)).status,404);
  assert.equal((await favorite(other,true)).status,404);
  assert.equal((await api(path)).json.data.stats.count,0);
});
