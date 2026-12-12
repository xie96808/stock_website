import test from "node:test";
import assert from "node:assert/strict";
import { prepareTestEnv, startTestServer } from "./helpers.js";

prepareTestEnv();
process.env.ADMIN_ENABLED = "1";

const { openDb } = await import("../src/db/connection.js");
const { getJiuCoinBalance } = await import("../src/lib/jiuCoin.js");
const { config } = await import("../src/lib/config.js");
const { getAdminAnalytics } = await import("../src/lib/adminAnalytics.js");
const { shanghaiDay } = await import("../src/lib/activity.js");
const { replayIntradaySettlement, returnBps } = await import("../../shared/intraday.js");

const ctx = await startTestServer();
const { api, register, stop, jar } = ctx;

test.after(async () => {
  await stop();
});

const stamp = Date.now().toString(36);
const clearJar = () => { for (const k of Object.keys(jar)) delete jar[k]; };

function charge(auth, key) {
  return api("/api/v1/intraday/sessions", {
    method: "POST",
    csrf: auth.csrfToken,
    headers: { "Idempotency-Key": key },
    body: {},
  });
}

function settle(auth, id, body) {
  return api(`/api/v1/intraday/sessions/${id}/settlement`, {
    method: "POST",
    csrf: auth.csrfToken,
    body,
  });
}

async function loginAs(username, password) {
  clearJar();
  const r = await api("/api/v1/auth/login", { method: "POST", body: { username, password } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.data.csrfToken;
}

async function adopt(person) {
  person.csrfToken = await loginAs(person.username, person.password);
  return person;
}

function rowById(id) {
  return openDb().prepare(`SELECT * FROM intraday_sessions WHERE id = ?`).get(id);
}

function tape(trades, { prev = 1000, close = 1000, code = "600000", date = "2024-06-03", tReturn = 9 } = {}) {
  return { stockCode: code, tradeDate: date, prevCloseCents: prev, closeCents: close, trades, tReturn };
}

const winBody = tape(
  [{ side: "buy", priceCents: 1000, index: 0 }, { side: "sell", priceCents: 1100, index: 1 }],
  { close: 1200 },
);
const loseBody = tape([{ side: "sell", priceCents: 900, index: 0 }], { close: 1000 });
const tieBody = tape([], { close: 1100, code: "000001", date: "2024-06-04" });

test("opening a round records one monitor row and does not open a cloud game", async () => {
  const auth = await register(`mon${stamp}`);
  const before = getJiuCoinBalance(auth.user.id);
  const key = `mon-open-${stamp}`;
  const created = await charge(auth, key);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.data.cost, 20);
  assert.equal(created.json.data.sessionId > 0, true);
  const row = rowById(created.json.data.sessionId);
  assert.equal(row.user_id, auth.user.id);
  assert.equal(row.status, "open");
  assert.equal(row.cost, 20);
  assert.equal(row.ref_id, `intraday:${key}`);
  assert.equal(row.settled_at, null);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM game_sessions WHERE user_id = ?`).get(auth.user.id).n, 0);

  const again = await charge(auth, key);
  assert.equal(again.status, 200);
  assert.equal(again.json.data.replay, true);
  assert.equal(again.json.data.sessionId, created.json.data.sessionId);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM intraday_sessions WHERE user_id = ?`).get(auth.user.id).n, 1);

  const mine = await api("/api/v1/me/games", { csrf: auth.csrfToken });
  assert.equal(mine.status, 200, JSON.stringify(mine.json));
  assert.deepEqual(mine.json.data.items, []);
});

test("a ledger row from before this monitor is not backfilled", async () => {
  const auth = await register(`old${stamp}`);
  const key = `legacy-${stamp}-key`;
  const ref = `intraday:${key}`;
  const balance = getJiuCoinBalance(auth.user.id);
  openDb().prepare(
    `INSERT INTO jiu_coin_ledger (user_id, delta, balance_after, reason, ref_type, ref_id)
     VALUES (?, -20, ?, 'game_create', 'game', ?)`
  ).run(auth.user.id, balance, ref);
  const replay = await charge(auth, key);
  assert.equal(replay.status, 200, JSON.stringify(replay.json));
  assert.equal(replay.json.data.replay, true);
  assert.equal(replay.json.data.sessionId, undefined);
  assert.equal(getJiuCoinBalance(auth.user.id), balance);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM intraday_sessions WHERE ref_id = ?`).get(ref).n, 0);
});

test("insufficient funds does not write a monitor row", async () => {
  const auth = await register(`poor${stamp}`);
  openDb().prepare(`UPDATE users SET jiu_coin_balance = 10 WHERE id = ?`).run(auth.user.id);
  const poor = await charge(auth, `poor-${stamp}-key`);
  assert.equal(poor.status, 402);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM intraday_sessions WHERE user_id = ?`).get(auth.user.id).n, 0);
});

test("settlement is recomputed on the server, idempotent, and not a leaderboard game", async () => {
  const auth = await register(`set${stamp}`);
  const key = `set-${stamp}-win`;
  const created = await charge(auth, key);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const id = created.json.data.sessionId;
  const balance = getJiuCoinBalance(auth.user.id);

  const reported = await settle(auth, id, winBody);
  assert.equal(reported.status, 200, JSON.stringify(reported.json));
  assert.equal(reported.json.data.replay, false);
  assert.equal(reported.json.data.beatHold, true);
  const expected = replayIntradaySettlement(winBody);
  assert.equal(expected.ok, true);
  const row = rowById(id);
  assert.equal(row.status, "settled");
  assert.equal(row.stock_code, "600000");
  assert.equal(row.trade_date, "2024-06-03");
  assert.equal(row.t_return_bps, returnBps(expected.result.tReturn));
  assert.equal(row.hold_return_bps, returnBps(expected.result.holdReturn));
  assert.equal(row.alpha_bps, returnBps(expected.result.alpha));
  assert.equal(row.trade_count, 2);
  assert.equal(row.buy_count, 1);
  assert.equal(row.sell_count, 1);
  assert.equal(row.start_cents, expected.result.start);
  assert.equal(row.end_cents, expected.result.end);
  assert.notEqual(row.t_return_bps, returnBps(9));
  assert.equal(reported.json.data.tReturn, row.t_return_bps / 10000);
  assert.equal(getJiuCoinBalance(auth.user.id), balance);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM game_sessions WHERE user_id = ?`).get(auth.user.id).n, 0);
  assert.equal(openDb().prepare(`SELECT COUNT(*) AS n FROM game_results`).get().n, 0);

  const again = await settle(auth, id, { ...winBody, ignored: true });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.data.replay, true);
  assert.equal(rowById(id).t_return_bps, row.t_return_bps);

  const clash = await settle(auth, id, { ...winBody, closeCents: 900 });
  assert.equal(clash.status, 409);
  assert.equal(clash.json.error.code, "SETTLEMENT_CONFLICT");
  assert.equal(rowById(id).close_cents, 1200);

  const other = await register(`oth${stamp}`);
  const stolen = await settle(other, id, winBody);
  assert.equal(stolen.status, 404);
  clearJar();
  const anon = await api(`/api/v1/intraday/sessions/${id}/settlement`, { method: "POST", body: winBody });
  assert.equal(anon.status, 401);

  await adopt(auth);
  const openId = (await charge(auth, `set-${stamp}-open`)).json.data.sessionId;
  const nope = await settle(auth, openId, tape(
    [{ side: "buy", priceCents: 1000, index: 0 }, { side: "buy", priceCents: 1000, index: 1 }],
  ));
  assert.equal(nope.status, 400);
  assert.equal(nope.json.error.code, "INVALID_SETTLEMENT");
  assert.equal(rowById(openId).status, "open");
  const backwards = await settle(auth, openId, tape([
    { side: "sell", priceCents: 1000, index: 2 },
    { side: "buy", priceCents: 1000, index: 1 },
  ]));
  assert.equal(backwards.status, 400);
  assert.equal(rowById(openId).status, "open");
  const badCode = await settle(auth, openId, { ...tieBody, stockCode: "60000" });
  assert.equal(badCode.status, 400);
  assert.equal((await settle(auth, 999999, tieBody)).status, 404);
});

test("admin analytics counts intraday on its own, from new rounds only", async () => {
  openDb().prepare(`DELETE FROM intraday_sessions`).run();
  const player = await register(`anp${stamp}`);
  const admin = await register(`ana${stamp}`);
  const gone = await register(`and${stamp}`);
  openDb().prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(admin.user.id);

  async function openSettled(auth, key, body) {
    const created = await charge(auth, key);
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const done = await settle(auth, created.json.data.sessionId, body);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    return created.json.data.sessionId;
  }

  await adopt(player);
  const winId = await openSettled(player, `an-${stamp}-win`, winBody);
  const loseId = await openSettled(player, `an-${stamp}-lose`, loseBody);
  const tieId = await openSettled(player, `an-${stamp}-tie`, tieBody);
  const open = await charge(player, `an-${stamp}-open`);
  assert.equal(open.status, 201, JSON.stringify(open.json));
  await adopt(admin);
  await openSettled(admin, `an-${stamp}-adm`, winBody);
  await adopt(gone);
  const dropped = await charge(gone, `an-${stamp}-del`);
  assert.equal(dropped.status, 201, JSON.stringify(dropped.json));
  openDb().prepare(`UPDATE users SET status = 'deleted', deleted_at = datetime('now') WHERE id = ?`).run(gone.user.id);
  await adopt(player);
  openDb().prepare(
    `INSERT INTO intraday_sessions (user_id, idempotency_key, ref_id, cost, status, started_at)
     VALUES (?, ?, ?, 20, 'settled', ?)`
  ).run(player.user.id, `ancient-${stamp}`, `intraday:ancient-${stamp}`, "2020-01-01T00:00:00.000Z");

  const classic = await api("/api/v1/games", {
    method: "POST",
    csrf: player.csrfToken,
    headers: { "Idempotency-Key": `classic-${stamp}` },
    body: { fillMode: "next_open", pick: { stockIndex: 0, windowStartIndex: 30, historyLength: 30 } },
  });
  assert.equal(classic.status, 201, JSON.stringify(classic.json));

  const denied = await api("/api/v1/admin/analytics", { csrf: player.csrfToken });
  assert.equal(denied.status, 403);

  await loginAs(admin.username, admin.password);
  const http = await api("/api/v1/admin/analytics?days=30");
  assert.equal(http.status, 200, JSON.stringify(http.json));
  const out = http.json.data;
  const intra = out.games.intraday;
  const replays = [winBody, loseBody, tieBody].map((body) => replayIntradaySettlement(body));
  const sumBps = (pick) => replays.reduce((s, r) => s + returnBps(pick(r.result)), 0);
  assert.equal(intra.started, 4);
  assert.equal(intra.settled, 3);
  assert.equal(intra.open, 1);
  assert.equal(intra.costTotal, 80);
  assert.equal(intra.beatHold, 1);
  assert.equal(intra.tieHold, 1);
  assert.equal(intra.loseHold, 1);
  assert.equal(intra.beatHoldRate, 1 / 3);
  assert.equal(intra.avgTReturn, sumBps((r) => r.tReturn) / 3 / 10000);
  assert.equal(intra.avgHoldReturn, sumBps((r) => r.holdReturn) / 3 / 10000);
  assert.equal(intra.avgAlpha, sumBps((r) => r.alpha) / 3 / 10000);
  assert.equal(intra.avgTradeCount, 1);
  const kind = out.games.byKind.find((k) => k.kind === "intraday");
  assert.deepEqual(kind, { kind: "intraday", started: 4, settled: 3 });
  const classicKind = out.games.byKind.find((k) => k.kind === "classic");
  assert.equal(classicKind.started, 1);
  assert.equal(out.games.startedWindow, 5);
  const today = shanghaiDay(Date.now());
  assert.equal(out.series.find((s) => s.day === today).games, 5);
  assert.equal(out.series.reduce((s, row) => s + row.games, 0), 5);

  const direct = getAdminAnalytics({ days: 30 });
  assert.equal(direct.games.intraday.started, 4);
  assert.equal(rowById(winId).status, "settled");
  assert.equal(rowById(loseId).alpha_bps < 0, true);
  assert.equal(rowById(tieId).alpha_bps, 0);
});

test("turning the mode off still accepts a settlement for a round already paid", async () => {
  const auth = await register(`flag${stamp}`);
  const created = await charge(auth, `flag-${stamp}-key`);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  config.intradayModeEnabled = false;
  try {
    const blocked = await charge(auth, `flag-${stamp}-next`);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.error.code, "FEATURE_DISABLED");
    const done = await settle(auth, created.json.data.sessionId, tieBody);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(rowById(created.json.data.sessionId).status, "settled");
  } finally {
    config.intradayModeEnabled = true;
  }
});
