import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prepareTestEnv, startTestServer } from "./helpers.js";

prepareTestEnv();
process.env.ADMIN_ENABLED = "1";

const { openDb } = await import("../src/db/connection.js");
const { getAdminAnalytics } = await import("../src/lib/adminAnalytics.js");
const { shanghaiDay } = await import("../src/lib/activity.js");
const { stakeSettlement } = await import("../../shared/stake.js");

const ctx = await startTestServer();
const { api, register, stop, jar } = ctx;
test.after(async () => { await stop(); });

const stamp = Date.now().toString(36);
const DAY = 86400000;
const clearJar = () => { for (const k of Object.keys(jar)) delete jar[k]; };

async function loginAs(username, password) {
  clearJar();
  const r = await api("/api/v1/auth/login", { method: "POST", body: { username, password } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.data.csrfToken;
}

function insertSession(userId, { key, stake, status, ppm = null, createdMs, profit = null, fee = null, payout = null }) {
  openDb().prepare(
    `INSERT INTO intraday_sessions (
      id, user_id, idempotency_key, code, trade_date, stock_name, prev_close_cents,
      stake, status, trades_json, return_ppm, profit, fee, payout, created_ms, settled_at
    ) VALUES (?, ?, ?, '000001', '2026-12-02', '测试股份', 1000, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    userId,
    key,
    stake,
    status,
    status === "settled" ? "[]" : null,
    ppm,
    profit,
    fee,
    payout,
    createdMs,
    status === "open" ? null : new Date(createdMs).toISOString(),
  );
}

test("admin analytics counts 韭币局（分时） from intraday_sessions, including older stakes", async () => {
  const now = Date.now();
  const player = await register(`iap${stamp}`);
  const quiet = await register(`iaq${stamp}`);
  const admin = await register(`iaa${stamp}`);
  const gone = await register(`iad${stamp}`);
  const guest = await register(`iag${stamp}`);
  const db = openDb();
  db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(admin.user.id);
  db.prepare(`UPDATE users SET status = 'disabled' WHERE id = ?`).run(quiet.user.id);
  db.prepare(`UPDATE users SET status = 'deleted', deleted_at = datetime('now') WHERE id = ?`).run(gone.user.id);
  db.prepare(`UPDATE users SET is_guest = 1 WHERE id = ?`).run(guest.user.id);

  const settledSpec = [
    { stake: 1000, ppm: 150000 },
    { stake: 2000, ppm: -50000 },
    { stake: 50, ppm: 200000 },
    { stake: 100, ppm: 0 },
    { stake: 500, ppm: -10000 },
    { stake: 20000, ppm: 10000 },
    { stake: 1000, ppm: 0, userId: quiet.user.id },
  ];
  const money = settledSpec.map((row) => stakeSettlement(row.stake, row.ppm));
  settledSpec.forEach((row, i) => {
    insertSession(row.userId || player.user.id, {
      key: `settled-${stamp}-${i}`,
      stake: row.stake,
      status: "settled",
      ppm: row.ppm,
      createdMs: i === 0 ? now - DAY : now,
      profit: money[i].profit,
      fee: money[i].fee,
      payout: money[i].payout,
    });
  });
  insertSession(player.user.id, { key: `open-${stamp}`, stake: 4000, status: "open", createdMs: now });
  insertSession(player.user.id, {
    key: `forfeit-${stamp}`,
    stake: 10000,
    status: "forfeited",
    createdMs: now,
    profit: -10000,
    fee: 0,
    payout: 0,
  });
  insertSession(admin.user.id, {
    key: `admin-${stamp}`, stake: 20000, status: "settled", ppm: 100000, createdMs: now, profit: 1, fee: 0, payout: 1,
  });
  insertSession(gone.user.id, {
    key: `gone-${stamp}`, stake: 777, status: "settled", ppm: 100000, createdMs: now, profit: 1, fee: 0, payout: 1,
  });
  insertSession(guest.user.id, {
    key: `guest-${stamp}`, stake: 888, status: "settled", ppm: 100000, createdMs: now, profit: 1, fee: 0, payout: 1,
  });
  insertSession(player.user.id, {
    key: `ancient-${stamp}`, stake: 99999, status: "settled", ppm: 100000, createdMs: now - 200 * DAY, profit: 1, fee: 0, payout: 1,
  });

  const playerCsrf = await loginAs(player.username, player.password);
  const classic = await api("/api/v1/games", {
    method: "POST",
    csrf: playerCsrf,
    headers: { "Idempotency-Key": `classic-${stamp}` },
    body: { fillMode: "next_open", pick: { stockIndex: 0, windowStartIndex: 30, historyLength: 30 } },
  });
  assert.equal(classic.status, 201, JSON.stringify(classic.json));

  const denied = await api("/api/v1/admin/analytics", { csrf: playerCsrf });
  assert.equal(denied.status, 403);

  await loginAs(admin.username, admin.password);
  const http = await api("/api/v1/admin/analytics?days=30");
  assert.equal(http.status, 200, JSON.stringify(http.json));
  const intra = http.json.data.games.intraday;
  const expectedStake = settledSpec.reduce((s, row) => s + row.stake, 0) + 4000 + 10000;
  const expectedProfit = money.reduce((s, row) => s + row.profit, 0);
  const expectedFee = money.reduce((s, row) => s + row.fee, 0);
  const expectedPayout = money.reduce((s, row) => s + row.payout, 0);
  const expectedSettledStake = settledSpec.reduce((s, row) => s + row.stake, 0);
  const expectedPpm = settledSpec.reduce((s, row) => s + row.ppm, 0);
  assert.equal(intra.started, 9);
  assert.equal(intra.settled, 7);
  assert.equal(intra.open, 1);
  assert.equal(intra.forfeited, 1);
  assert.equal(intra.stakeTotal, expectedStake);
  assert.equal(intra.openStake, 4000);
  assert.equal(intra.settledStake, expectedSettledStake);
  assert.equal(intra.forfeitedStake, 10000);
  assert.equal(intra.profitTotal, expectedProfit);
  assert.equal(intra.feeTotal, expectedFee);
  assert.equal(intra.payoutTotal, expectedPayout);
  assert.equal(intra.netTotal, expectedPayout - expectedSettledStake);
  assert.equal(intra.avgReturn, expectedPpm / settledSpec.length / 1_000_000);
  assert.equal(expectedStake, 38650);
  assert.ok(settledSpec.some((row) => row.stake === 50));
  assert.ok(settledSpec.some((row) => row.stake === 100));
  assert.ok(settledSpec.some((row) => row.stake === 500));

  const kind = http.json.data.games.byKind.find((k) => k.kind === "intraday");
  assert.deepEqual(kind, { kind: "intraday", started: 9, settled: 7 });
  const classicKind = http.json.data.games.byKind.find((k) => k.kind === "classic");
  assert.equal(classicKind.started, 1);
  assert.equal(http.json.data.games.startedWindow, 10);
  const today = shanghaiDay(now);
  const yesterday = shanghaiDay(now - DAY);
  assert.equal(http.json.data.series.find((s) => s.day === today).games, 9);
  assert.equal(http.json.data.series.find((s) => s.day === yesterday).games, 1);
  assert.equal(http.json.data.series.reduce((s, row) => s + row.games, 0), 10);

  const direct = getAdminAnalytics({ days: 30, now });
  assert.equal(direct.games.intraday.started, 9);
  assert.equal(direct.games.intraday.stakeTotal, expectedStake);
  assert.equal(direct.games.intraday.forfeited, 1);
  assert.equal(direct.retention.activation.played >= 1, true);
});
