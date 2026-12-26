import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { prepareTestEnv, startTestServer } from "../helpers.js";
import { NOW } from "./fixture.js";
import { PVP_INTRADAY_BAR_MS, intradayPlaybackEnd } from "../../../shared/pvpIntraday.js";

prepareTestEnv();

const { openDb, closeDb } = await import("../../src/db/connection.js");
const { migrate } = await import("../../src/db/migrate.js");
const { config } = await import("../../src/lib/config.js");
const { createChallenge, acceptChallenge, markReady } = await import("../../src/lib/pvp/challenges.js");
const { lockIntradayTrade, setIntradaySessionPicker, settleIntradayMatch } = await import("../../src/lib/pvp/intradayMatch.js");
const { readMatchView } = await import("../../src/lib/pvp/match.js");
const { getJiuCoinBalance } = await import("../../src/lib/jiuCoin.js");

config.pvpBattleEnabled = true;
config.pvpIntradayEnabled = true;

migrate();

const bars = Array.from({ length: 238 }, () => [1000, 80]);
bars[1] = [1100, 80];
bars[2] = [700, 80];
bars[3] = [800, 80];
bars[4] = [1000, 80];
bars[40] = [1300, 90];
bars[237] = [1100, 80];

setIntradaySessionPicker(() => ({
  code: "600519",
  name: "测试股份",
  date: "2024-08-08",
  prevCloseCents: 1000,
  bars,
  research: { daily: Array.from({ length: 30 }, () => [990, 1000, 1010, 980, 200]), minutes: Array(238).fill(1000) },
}));

const ctx = await startTestServer();
const { api, register, stop, jar } = ctx;

test.after(async () => {
  setIntradaySessionPicker(null);
  await stop();
  closeDb();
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

function key(label) {
  return `rv-${label}-${crypto.randomUUID().replace(/-/g, "")}`.slice(0, 80);
}

function seedClassics(userId) {
  const db = openDb();
  db.prepare(
    `INSERT OR IGNORE INTO datasets (version, file_path, sha256, stock_count)
     VALUES ('pvp-review-ds', 'test', 'abc', 1)`
  ).run();
  for (let i = 0; i < 3; i += 1) {
    const id = `classic-${userId}-${i}-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO game_sessions (
        id, user_id, create_key, create_payload_hash, rule_version, dataset_version,
        fill_mode, stock_code, stock_name, stock_index, window_start, history_length,
        game_days, snapshot_json, snapshot_sha256, status, started_at, expires_at,
        finished_at, game_kind
      ) VALUES (
        ?, ?, ?, 'h', 'sim30-mtm-v1', 'pvp-review-ds',
        'next_open', '000001', '测试', 0, 30, 30,
        30, '{}', 'abc', 'settled', '2026-10-01T00:00:00.000Z', '2026-10-08T00:00:00.000Z',
        '2026-10-01T00:00:00.000Z', 'classic'
      )`
    ).run(id, userId, id);
    db.prepare(
      `INSERT INTO game_results (
        game_id, submission_hash, actions_json, trades_json, return_ppm,
        equity_multiple_decimal, trade_count, validity
      ) VALUES (?, 's', '[]', '[]', 0, '1', 0, 'valid')`
    ).run(id);
  }
}

function fund(userId, n = 50000) {
  openDb().prepare(`UPDATE users SET jiu_coin_balance = ? WHERE id = ?`).run(n, userId);
}

async function readyPlayer(label) {
  const auth = await register(`pvr${label}${Date.now().toString(36)}`.slice(0, 20));
  seedClassics(auth.user.id);
  fund(auth.user.id);
  return auth;
}

function startPair(a, b, now) {
  const db = openDb();
  const created = createChallenge(db, {
    fromUserId: a.user.id,
    toUserId: b.user.id,
    createKey: key("ch"),
    now,
    mode: "intraday",
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  const accepted = acceptChallenge(db, { challengeId: created.challenge.id, userId: b.user.id, now });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal(markReady(db, { matchId: accepted.matchId, userId: a.user.id, now }).waiting, true);
  const second = markReady(db, { matchId: accepted.matchId, userId: b.user.id, now });
  assert.equal(second.started, true, JSON.stringify(second));
  const row = db.prepare(`SELECT started_at FROM pvp_matches WHERE id = ?`).get(accepted.matchId);
  return { matchId: accepted.matchId, startedAt: row.started_at };
}

function trade(userId, matchId, startedAt, side, index) {
  const now = startedAt + index * PVP_INTRADAY_BAR_MS + 20;
  const result = lockIntradayTrade(openDb(), {
    matchId,
    userId,
    side,
    barIndex: index,
    commandKey: key("tr"),
    now,
  });
  assert.equal(result.accepted, true, JSON.stringify(result));
}

function settle(matchId, startedAt) {
  const done = settleIntradayMatch(openDb(), matchId, intradayPlaybackEnd(startedAt));
  assert.equal(done.ok, true, JSON.stringify(done));
}

function unlock(auth, id) {
  return api(`/api/v1/pvp/matches/${id}/review`, {
    method: "POST",
    csrf: auth.csrfToken,
    body: {},
  });
}

function ledger(userId) {
  return openDb().prepare(
    `SELECT delta, ref_id FROM jiu_coin_ledger WHERE user_id = ? AND reason = 'pvp_intraday_review_purchase' ORDER BY id`
  ).all(userId);
}

async function settledMatch({ trades = true, now = NOW } = {}) {
  const a = await readyPlayer("a");
  const b = await readyPlayer("b");
  const pair = startPair(a, b, now);
  if (trades) {
    trade(a.user.id, pair.matchId, pair.startedAt, "sell", 1);
    trade(a.user.id, pair.matchId, pair.startedAt, "buy", 3);
    trade(b.user.id, pair.matchId, pair.startedAt, "buy", 2);
  }
  settle(pair.matchId, pair.startedAt);
  fund(a.user.id);
  fund(b.user.id);
  return { a, b, ...pair };
}

test("unlock charges 20 once and a repeat call does not charge again", async () => {
  const { a, matchId } = await settledMatch({ now: NOW + 10_000 });
  const auth = await login(a);
  const view = await api(`/api/v1/pvp/matches/${matchId}`);
  assert.equal(view.status, 200, JSON.stringify(view.json));
  assert.equal(view.json.data.deepReview.unlocked, false);
  assert.equal(view.json.data.deepReview.price, 20);

  const before = getJiuCoinBalance(auth.user.id);
  const first = await unlock(auth, matchId);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.data.unlocked, true);
  assert.equal(first.json.data.alreadyUnlocked, false);
  assert.equal(first.json.data.balance, before - 20);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);
  assert.equal(ledger(auth.user.id).length, 1);
  assert.equal(ledger(auth.user.id)[0].delta, -20);

  const again = await unlock(auth, matchId);
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.data.alreadyUnlocked, true);
  assert.equal(again.json.data.balance, before - 20);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);
  assert.equal(ledger(auth.user.id).length, 1);

  const afterView = await api(`/api/v1/pvp/matches/${matchId}`);
  assert.equal(afterView.json.data.deepReview.unlocked, true);
});

test("each participant unlocks independently", async () => {
  const { a, b, matchId } = await settledMatch({ now: NOW + 20_000 });
  const authA = await login(a);
  const first = await unlock(authA, matchId);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const authB = await login(b);
  const beforeB = getJiuCoinBalance(b.user.id);
  const second = await unlock(authB, matchId);
  assert.equal(second.status, 200, JSON.stringify(second.json));
  assert.equal(second.json.data.alreadyUnlocked, false);
  assert.equal(getJiuCoinBalance(b.user.id), beforeB - 20);
  const viewB = await api(`/api/v1/pvp/matches/${matchId}`);
  assert.equal(viewB.json.data.deepReview.unlocked, true);
  const authA2 = await login(a);
  const viewA = await api(`/api/v1/pvp/matches/${matchId}`);
  assert.equal(viewA.json.data.deepReview.unlocked, true);
  assert.equal(authA2.user.id, a.user.id);
});

test("insufficient funds returns 402 余额不足 and does not unlock", async () => {
  const { a, matchId } = await settledMatch({ now: NOW + 30_000 });
  const auth = await login(a);
  openDb().prepare(`UPDATE users SET jiu_coin_balance = 10 WHERE id = ?`).run(auth.user.id);
  const poor = await unlock(auth, matchId);
  assert.equal(poor.status, 402);
  assert.equal(poor.json.error.code, "INSUFFICIENT_FUNDS");
  assert.equal(poor.json.error.message, "余额不足");
  assert.equal(String(poor.json.error.message).includes("韭币"), false);
  assert.equal(getJiuCoinBalance(auth.user.id), 10);
  assert.equal(ledger(auth.user.id).length, 0);
  assert.equal(
    openDb().prepare(`SELECT COUNT(*) AS n FROM pvp_intraday_reviews WHERE match_id = ?`).get(matchId).n,
    0,
  );
});

test("rejects non-participant, unfinished, 0-trade, daily, guest and anonymous", async () => {
  const { a, b, matchId } = await settledMatch({ now: NOW + 40_000 });

  const other = await readyPlayer("x");
  const stolen = await unlock(other, matchId);
  assert.equal(stolen.status, 404);

  const openA = await readyPlayer("p");
  const openB = await readyPlayer("q");
  const playing = startPair(openA, openB, NOW + 50_000);
  const earlyAuth = await login(openA);
  const early = await unlock(earlyAuth, playing.matchId);
  assert.equal(early.status, 409);
  assert.equal(early.json.error.code, "NOT_SETTLED");

  const empty = await settledMatch({ trades: false, now: NOW + 60_000 });
  const emptyAuth = await login(empty.a);
  const none = await unlock(emptyAuth, empty.matchId);
  assert.equal(none.status, 422);
  assert.equal(none.json.error.code, "NO_TRADES");

  const dailyA = await readyPlayer("d");
  const dailyB = await readyPlayer("e");
  const db = openDb();
  const created = createChallenge(db, {
    fromUserId: dailyA.user.id,
    toUserId: dailyB.user.id,
    createKey: key("dy"),
    now: NOW + 70_000,
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  const accepted = acceptChallenge(db, { challengeId: created.challenge.id, userId: dailyB.user.id, now: NOW + 70_000 });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  const dailyAuth = await login(dailyA);
  const daily = await unlock(dailyAuth, accepted.matchId);
  assert.equal(daily.status, 409);
  assert.equal(daily.json.error.code, "NOT_INTRADAY");

  clearJar();
  const guest = await api("/api/v1/auth/guest", { method: "POST" });
  assert.equal(guest.status, 201, JSON.stringify(guest.json));
  const blocked = await api(`/api/v1/pvp/matches/${matchId}/review`, {
    method: "POST",
    csrf: guest.json.data.csrfToken,
    body: {},
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, "GUEST_RESTRICTED");

  clearJar();
  const anon = await api(`/api/v1/pvp/matches/${matchId}/review`, { method: "POST", body: {} });
  assert.equal(anon.status, 401);

  const owner = await login(a);
  const okOwner = await unlock(owner, matchId);
  assert.equal(okOwner.status, 200, JSON.stringify(okOwner.json));
  assert.equal(b.user.id !== a.user.id, true);
});

test("review purchase does not enter WEEK_NET_REASONS", () => {
  const src = readFileSync(new URL("../../src/lib/coinBoard.js", import.meta.url), "utf8");
  assert.equal(src.includes("pvp_intraday_review_purchase"), false);
  const view = readMatchView(openDb(), { matchId: "missing", viewerId: 1, now: Date.now() });
  assert.equal(view, null);
});

test("archive keeps PvP reviews and favorites private to the purchasing seat", async () => {
  const {a,b,matchId}=await settledMatch({now:NOW+1_400_000});
  const owner=await login(a);
  const history="/api/v1/me/archive?tab=pvp";
  const first=await api(history);
  assert.equal(first.status,200,JSON.stringify(first.json));
  assert.equal(first.json.data.items[0].gameId,matchId);
  assert.equal(first.json.data.items[0].owned,false);
  assert.equal(first.json.data.items[0].tradeCount,2);
  assert.equal((await unlock(owner,matchId)).status,200);
  const mark=await api("/api/v1/me/archive/pvp/"+matchId+"/favorite",{method:"POST",csrf:owner.csrfToken,body:{starred:true}});
  assert.equal(mark.status,200);
  for (const filter of ["owned","starred"]) {
    assert.equal((await api(history+"&filter="+filter)).json.data.items.length,1);
  }
  await login(b);
  const other=(await api(history)).json.data.items[0];
  assert.equal(other.starred,false);
  assert.equal(other.owned,false);
  assert.equal(other.tradeCount,1);
});
