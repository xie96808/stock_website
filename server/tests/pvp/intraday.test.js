import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prepareTestEnv } from "../helpers.js";
import { NOW, balanceOf, seedUser } from "./fixture.js";
import { PVP_INTRADAY_RESEARCH_MS, PVP_INTRADAY_BAR_MS, PVP_INTRADAY_COUNTDOWN_MS, intradayPlaybackEnd } from "../../../shared/pvpIntraday.js";

prepareTestEnv();

const { openDb, closeDb } = await import("../../src/db/connection.js");
const { migrate } = await import("../../src/db/migrate.js");
const { config } = await import("../../src/lib/config.js");
const { createChallenge, acceptChallenge, markReady } = await import("../../src/lib/pvp/challenges.js");
const { createShareLink, joinShareLink } = await import("../../src/lib/pvp/shares.js");
const { readMatchView, forfeitMatch } = await import("../../src/lib/pvp/match.js");
const { lockIntradayTrade, livePayloads, setIntradaySessionPicker, settleIntradayMatch, tickIntraday } = await import("../../src/lib/pvp/intradayMatch.js");
const { ensureBotsSeeded, listBotUsers } = await import("../../src/lib/pvp/botUsers.js");
const { listMyMatches } = await import("../../src/lib/pvp/lobby.js");
const { adminOverview } = await import("../../src/lib/pvp/reports.js");

config.pvpBattleEnabled = true;
config.pvpIntradayEnabled = true;
config.pvpBotsEnabled = true;

migrate();
const db = openDb();
ensureBotsSeeded(db);

const SECRET = "贵州茅台";
const CODE = "600519";
const DATE = "2024-08-08";

function barsForTie() {
  const bars = Array.from({ length: 238 }, () => [1000, 80]);
  bars[1] = [1100, 80];
  bars[2] = [700, 80];
  bars[3] = [800, 80];
  bars[4] = [1000, 80];
  return bars;
}

setIntradaySessionPicker(() => ({
  code: CODE,
  name: SECRET,
  date: DATE,
  prevCloseCents: 1000,
  bars: barsForTie(),
  research: { daily: Array.from({length:30}, () => [990,1000,1010,980,200]), minutes: Array(238).fill(1000) },
}));

let keyN = 0;
function key(label) {
  keyN += 1;
  return `id-${label}-${keyN}-${crypto.randomUUID().replace(/-/g, "")}`.slice(0, 80);
}
function user(label) {
  return seedUser(db, { name: `${label}-${crypto.randomUUID()}` });
}

test.after(() => {
  setIntradaySessionPicker(null);
  closeDb();
});

function startPair(now = NOW) {
  const a = user("a");
  const b = user("b");
  const created = createChallenge(db, {
    fromUserId: a,
    toUserId: b,
    createKey: key("ch"),
    now,
    mode: "intraday",
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.challenge.mode, "intraday");
  const accepted = acceptChallenge(db, { challengeId: created.challenge.id, userId: b, now });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  const first = markReady(db, { matchId: accepted.matchId, userId: a, now });
  assert.equal(first.waiting, true);
  const second = markReady(db, { matchId: accepted.matchId, userId: b, now });
  assert.equal(second.started, true, JSON.stringify(second));
  const row = db.prepare(`SELECT mode, started_at, status, round_deadline_at FROM pvp_matches WHERE id = ?`).get(accepted.matchId);
  assert.equal(row.mode, "intraday");
  assert.equal(row.status, "playing");
  assert.equal(row.started_at, now + PVP_INTRADAY_RESEARCH_MS + PVP_INTRADAY_COUNTDOWN_MS);
  assert.equal(row.round_deadline_at, null);
  return { a, b, matchId: accepted.matchId, startedAt: row.started_at };
}

test("migration renames 做T机器神 and keeps the other bots", () => {
  const names = listBotUsers(db).map((row) => row.nickname).sort();
  assert.deepEqual(names, ["杭州小韭菜", "波段菠菜机", "追涨小白条"].sort());
  db.prepare(`UPDATE users SET nickname = '做T机器神' WHERE username_normalized = '__pvp_bot_1'`).run();
  ensureBotsSeeded(db);
  const again = db.prepare(`SELECT nickname FROM users WHERE username_normalized = '__pvp_bot_1'`).get();
  assert.equal(again.nickname, "杭州小韭菜");
  assert.equal(
    db.prepare(`SELECT nickname FROM users WHERE username_normalized = '__pvp_bot_2'`).get().nickname,
    "波段菠菜机",
  );
});

test("playing view is anonymized and the clock rejects future or stale minutes", () => {
  const { a, b, matchId, startedAt } = startPair();
  const early = readMatchView(db, { matchId, viewerId: a, now: startedAt - 1000 });
  assert.equal(early.mode, "intraday");
  assert.equal(early.phase, "countdown");
  assert.equal(early.countdownMs, 3000);
  const preview = readMatchView(db, {matchId, viewerId:a, now:startedAt - 13000});
  const other = readMatchView(db, {matchId, viewerId:b, now:startedAt - 3001});
  assert.equal(preview.phase, "research");
  assert.equal(other.phase, "research");
  assert.equal(preview.research.daily.length, 30);
  assert.equal(preview.research.minutes.length, 238);
  assert.deepEqual(preview.research, other.research);
  assert.deepEqual(preview.market.bars, []);
  assert.equal(preview.me.canBuy, false);
  assert.equal(preview.me.canSell, false);
  assert.equal(readMatchView(db, {matchId,viewerId:b,now:startedAt - 3000}).phase,"countdown");
  const match = db.prepare("SELECT * FROM pvp_matches WHERE id = ?").get(matchId);
  for (const {payload} of livePayloads(db,match,startedAt - 8000)) {
    assert.equal(payload.phase, "research");
    assert.deepEqual(payload.bars, []);
    assert.equal(payload.canSell, false);
    assert.equal(payload.canBuy, false);
  }
  assert.equal(early.market.prevCloseCents, 1000);
  assert.equal(early.barMs * early.barCount, 120000);
  assert.equal(readMatchView(db, {matchId, viewerId:a, now:startedAt+60000}).market.bars.length, 120);
  assert.equal(settleIntradayMatch(db, matchId, startedAt+119999).waiting, true);
  assert.equal(early.market.bars.length, 0);
  assert.equal(early.identity, undefined);
  const blob = JSON.stringify(early);
  assert.equal(blob.includes(CODE), false);
  assert.equal(blob.includes(SECRET), false);
  assert.equal(blob.includes(DATE), false);
  assert.equal(early.opponent.trades, undefined);
  assert.equal(early.opponent.shares, undefined);

  const now = startedAt + 10 * PVP_INTRADAY_BAR_MS + 30;
  const view = readMatchView(db, { matchId, viewerId: a, now });
  assert.equal(view.barIndex, 10);
  assert.equal(view.market.bars.length, 11);
  assert.equal(JSON.stringify(view).includes(SECRET), false);
  assert.equal(view.opponent.trades, undefined);

  const bought = lockIntradayTrade(db, {
    matchId, userId: a, side: "buy", barIndex: 10, commandKey: key("buy"), now,
  });
  assert.equal(bought.accepted, true, JSON.stringify(bought));
  assert.equal(bought.priceCents, 1000);
  assert.equal(bought.shares, 2);

  const future = lockIntradayTrade(db, {
    matchId, userId: a, side: "sell", barIndex: 11, commandKey: key("fut"), now,
  });
  assert.equal(future.ok, false);
  assert.match(future.message, /还没走到/);

  const staleNow = startedAt + 40 * PVP_INTRADAY_BAR_MS;
  const stale = lockIntradayTrade(db, {
    matchId, userId: b, side: "buy", barIndex: 1, commandKey: key("late"), now: staleNow,
  });
  assert.equal(stale.ok, false);
  assert.match(stale.message, /已经过去/);

  const storedKey = db.prepare(
    `SELECT command_key FROM pvp_intraday_trades WHERE match_id = ? AND user_id = ?`
  ).get(matchId, a).command_key;
  const same = lockIntradayTrade(db, {
    matchId, userId: a, side: "buy", barIndex: 10, commandKey: storedKey, now: staleNow,
  });
  assert.equal(same.accepted, true);
  assert.equal(balanceOf(db, a), 500 - config.pvpEntryCost);
});

test("disconnect does not forfeit; reconnect sees the current minute; clock settles and shares Elo", () => {
  const { a, b, matchId, startedAt } = startPair(NOW + 60_000);
  const buyAt = startedAt + 2 * PVP_INTRADAY_BAR_MS + 20;
  const bought = lockIntradayTrade(db, {
    matchId, userId: a, side: "sell", barIndex: 1, commandKey: key("sell"), now: buyAt,
  });
  assert.equal(bought.accepted, true, JSON.stringify(bought));
  const before = db.prepare(`SELECT rating, wins FROM pvp_ratings WHERE user_id = ?`).get(a);
  const mid = startedAt + 30 * PVP_INTRADAY_BAR_MS;
  const back = readMatchView(db, { matchId, viewerId: a, now: mid });
  assert.equal(back.status, "playing");
  assert.equal(back.barIndex, 30);
  assert.equal(back.me.trades.length, 1);
  assert.equal(back.me.trades[0].side, "sell");
  assert.notEqual(back.terminal?.reason, "forfeit");

  const quiet = tickIntraday(db, mid);
  assert.equal(quiet.find((row) => row.matchId === matchId)?.finished, false);
  const still = db.prepare(`SELECT status FROM pvp_matches WHERE id = ?`).get(matchId);
  assert.equal(still.status, "playing");

  const done = settleIntradayMatch(db, matchId, intradayPlaybackEnd(startedAt));
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.notEqual(done.reason, "forfeit");
  const view = readMatchView(db, { matchId, viewerId: a, now: intradayPlaybackEnd(startedAt) + 10 });
  assert.equal(view.status, "settled");
  assert.equal(view.deepReview.unlocked, false);
  assert.equal(view.deepReview.price, 20);
  assert.equal(view.identity.stockCode, CODE);
  assert.equal(view.identity.stockName, SECRET);
  assert.equal(view.identity.tradeDate, DATE);
  assert.equal(view.market.bars.length, 238);
  assert.ok(view.review.trend.includes(SECRET));
  assert.ok(view.opponent.trades);
  const rating = db.prepare(`SELECT rating, wins, losses, draws, games FROM pvp_ratings WHERE user_id = ?`).get(a);
  assert.ok(rating.games >= (before?.games || 0) + 1);
  assert.equal(rating.wins + rating.losses + rating.draws, rating.games);
  const listed = listMyMatches(db, a, { limit: 5 });
  assert.equal(listed.entries[0].mode, "intraday");
  const overview = adminOverview(db);
  assert.equal(typeof overview.intradayPlaying, "number");
  assert.equal(overview.dailyPlaying + overview.intradayPlaying, overview.playing);
});

test("equal return is split by drawdown; a true tie refunds", () => {
  const { a, b, matchId, startedAt } = startPair(NOW + 120_000);
  const at = (index) => startedAt + index * PVP_INTRADAY_BAR_MS + 15;
  assert.equal(lockIntradayTrade(db, {
    matchId, userId: a, side: "sell", barIndex: 1, commandKey: key("as"), now: at(1),
  }).accepted, true);
  assert.equal(lockIntradayTrade(db, {
    matchId, userId: b, side: "buy", barIndex: 2, commandKey: key("bb"), now: at(2),
  }).accepted, true);
  assert.equal(lockIntradayTrade(db, {
    matchId, userId: a, side: "buy", barIndex: 3, commandKey: key("ab"), now: at(3),
  }).accepted, true);
  assert.equal(lockIntradayTrade(db, {
    matchId, userId: b, side: "sell", barIndex: 4, commandKey: key("bs"), now: at(4),
  }).accepted, true);
  const settled = settleIntradayMatch(db, matchId, intradayPlaybackEnd(startedAt));
  assert.equal(settled.reason, "completed_drawdown", JSON.stringify(settled));
  assert.equal(settled.winnerUserId, a);
  const view = readMatchView(db, { matchId, viewerId: a, now: intradayPlaybackEnd(startedAt) });
  assert.equal(view.me.outcome, "win");
  assert.equal(view.me.returnPpm, view.opponent.returnPpm);
  assert.ok(view.me.mddPpm < view.opponent.mddPpm);
  assert.equal(view.me.coinDelta, config.pvpWinReward - config.pvpEntryCost);

  const tie = startPair(NOW + 180_000);
  const drawn = settleIntradayMatch(db, tie.matchId, intradayPlaybackEnd(tie.startedAt));
  assert.equal(drawn.reason, "completed_draw");
  assert.equal(drawn.winnerUserId, null);
  assert.equal(balanceOf(db, tie.a), 500);
  const tieView = readMatchView(db, { matchId: tie.matchId, viewerId: tie.a, now: intradayPlaybackEnd(tie.startedAt) });
  assert.equal(tieView.me.outcome, "draw");
});

test("explicit 认输 still forfeits, and the flag blocks a new intraday match", () => {
  const { a, b, matchId, startedAt } = startPair(NOW + 240_000);
  const forfeited = forfeitMatch(db, {
    matchId, userId: a, commandKey: key("ff"), now: startedAt + 1000,
  });
  assert.equal(forfeited.ok, true, JSON.stringify(forfeited));
  const view = readMatchView(db, { matchId, viewerId: b, now: startedAt + 1000 });
  assert.equal(view.terminal.reason, "forfeit");
  assert.equal(view.me.outcome, "win");

  config.pvpIntradayEnabled = false;
  const blocked = createChallenge(db, {
    fromUserId: user("off"),
    toUserId: user("off2"),
    createKey: key("off"),
    now: NOW + 300_000,
    mode: "intraday",
  });
  assert.equal(blocked.code, "FEATURE_DISABLED");
  const daily = createChallenge(db, {
    fromUserId: user("day"),
    toUserId: user("day2"),
    createKey: key("day"),
    now: NOW + 300_000,
  });
  assert.equal(daily.ok, true);
  assert.equal(daily.challenge.mode, "daily");
  config.pvpIntradayEnabled = true;
});

test("share links keep the selected mode", () => {
  const host = user("host");
  const guest = user("guest");
  const link = createShareLink(db, { userId: host, now: NOW + 400_000, mode: "intraday" });
  assert.equal(link.ok, true, JSON.stringify(link));
  assert.equal(link.mode, "intraday");
  const again = createShareLink(db, { userId: host, now: NOW + 400_000, mode: "intraday" });
  assert.equal(again.replay, true);
  assert.equal(again.code, link.code);
  const joined = joinShareLink(db, { code: link.code, userId: guest, now: NOW + 400_000 });
  assert.equal(joined.ok, true, JSON.stringify(joined));
  const mode = db.prepare(`SELECT mode FROM pvp_matches WHERE id = ?`).get(joined.matchId).mode;
  assert.equal(mode, "intraday");
});

test("杭州小韭菜 sells a spike during 分时对战", () => {
  const closes = Array.from({ length: 238 }, () => 1000);
  closes[40] = 1040;
  setIntradaySessionPicker(() => ({
    code: CODE,
    name: SECRET,
    date: DATE,
    prevCloseCents: 1000,
    bars: closes.map((c) => [c, 50]),
  }));
  const human = user("human");
  const bot = db.prepare(`SELECT id FROM users WHERE username_normalized = '__pvp_bot_1'`).get();
  const created = createChallenge(db, {
    fromUserId: human,
    toUserId: bot.id,
    createKey: key("bot"),
    now: NOW + 500_000,
    mode: "intraday",
  });
  assert.equal(created.autoAccepted, true, JSON.stringify(created));
  const started = markReady(db, { matchId: created.matchId, userId: human, now: NOW + 500_000 });
  assert.equal(started.started, true, JSON.stringify(started));
  const startedAt = db.prepare(`SELECT started_at FROM pvp_matches WHERE id = ?`).get(created.matchId).started_at;
  const tick = tickIntraday(db, startedAt + 40 * PVP_INTRADAY_BAR_MS + 20);
  assert.equal(tick.some((row) => row.matchId === created.matchId && row.traded), true);
  const trade = db.prepare(
    `SELECT side, bar_index, source FROM pvp_intraday_trades WHERE match_id = ? AND user_id = ?`
  ).get(created.matchId, bot.id);
  assert.equal(trade.source, "bot");
  assert.equal(trade.side, "sell");
  assert.equal(trade.bar_index, 40);
  const humanView = readMatchView(db, {
    matchId: created.matchId,
    viewerId: human,
    now: startedAt + 40 * PVP_INTRADAY_BAR_MS + 20,
  });
  assert.equal(humanView.opponent.trades, undefined);
  assert.equal(JSON.stringify(humanView).includes(SECRET), false);
  setIntradaySessionPicker(() => ({
    code: CODE,
    name: SECRET,
    date: DATE,
    prevCloseCents: 1000,
    bars: barsForTie(),
  }));
});

test("a second lot and a buy after going flat ignore cash", () => {
  const { a, matchId, startedAt } = startPair(NOW + 800_000);
  const bars = Array.from({ length: 238 }, () => [1000, 10]);
  bars[10] = [1500, 10];
  bars[12] = [200, 10];
  bars[14] = [100, 10];
  bars[16] = [1800, 10];
  bars[17] = [4242, 7];
  const snap = {
    kind: "intraday",
    prevCloseCents: 1000,
    bars,
    stockCode: CODE,
    stockName: SECRET,
    tradeDate: DATE,
    barMs: PVP_INTRADAY_BAR_MS,
    countdownMs: PVP_INTRADAY_COUNTDOWN_MS,
  };
  db.prepare(`UPDATE pvp_matches SET snapshot_json = ? WHERE id = ?`).run(JSON.stringify(snap), matchId);
  const at = (index) => startedAt + index * PVP_INTRADAY_BAR_MS + 20;
  const before = readMatchView(db, { matchId, viewerId: a, now: at(10) });
  assert.equal(before.me.shares, 1);
  assert.equal(before.me.cashCents, 1000);
  assert.equal(before.me.canBuy, true);
  assert.equal(before.market.bars.length, 11);
  assert.equal(JSON.stringify(before.market.bars).includes("4242"), false);

  const bought = lockIntradayTrade(db, {
    matchId, userId: a, side: "buy", barIndex: 10, commandKey: key("hi"), now: at(10),
  });
  assert.equal(bought.accepted, true, JSON.stringify(bought));
  assert.equal(bought.shares, 2);
  assert.equal(bought.cashCents, 1000 - 1500);
  assert.equal(bought.canBuy, false);

  assert.equal(lockIntradayTrade(db, {
    matchId, userId: a, side: "sell", barIndex: 12, commandKey: key("s1"), now: at(12),
  }).shares, 1);
  const flat = lockIntradayTrade(db, {
    matchId, userId: a, side: "sell", barIndex: 14, commandKey: key("s2"), now: at(14),
  });
  assert.equal(flat.accepted, true, JSON.stringify(flat));
  assert.equal(flat.shares, 0);
  assert.ok(flat.cashCents < 1800);
  assert.equal(flat.canBuy, true);

  const again = lockIntradayTrade(db, {
    matchId, userId: a, side: "buy", barIndex: 16, commandKey: key("back"), now: at(16),
  });
  assert.equal(again.accepted, true, JSON.stringify(again));
  assert.equal(again.shares, 1);
  assert.ok(again.cashCents < 0);
  assert.equal(again.canBuy, true);
  assert.equal(again.canSell, true);

  const row = db.prepare(`SELECT * FROM pvp_matches WHERE id = ?`).get(matchId);
  const mine = livePayloads(db, row, at(16)).find((item) => item.userId === a).payload;
  assert.equal(mine.barIndex, 16);
  assert.equal(mine.bars.length, 17);
  assert.equal(JSON.stringify(mine.bars).includes("4242"), false);
  assert.equal(mine.shares, 1);
  assert.equal(mine.canBuy, true);
  assert.equal(mine.cashCents, again.cashCents);
});

test("real history pack selects only preceding dates, matching the minute close", async () => {
  const { researchPool, researchFor } = await import("../../src/lib/pvp/premarket.js");
  const { fileURLToPath } = await import("node:url");
  const dir = fileURLToPath(new URL("../../../data/intraday/", import.meta.url));
  const pack = researchPool(dir);
  assert.ok(pack.index.pool.length > 0);
  const [code, date, prev] = pack.index.pool[0];
  const research = researchFor(pack, code, date, prev);
  const end = pack.history[code].findIndex(row => row[0] === date);
  assert.deepEqual(research.daily, pack.history[code].slice(end-30, end).map(row => row.slice(1)));
  assert.equal(research.minutes.length, 238);
  assert.equal(research.minutes.at(-1), prev);
  assert.equal(researchFor(pack, code, date, prev + 1), null);
});

test("solo intraday leaderboard ignores both seats of a settled PvP match", async () => {
  const { getLeaderboard } = await import("../../src/lib/leaderboard.js");
  const { a,b,matchId,startedAt } = startPair(NOW + 990_000);
  db.prepare("UPDATE users SET leaderboard_opt_in=1 WHERE id IN (?,?)").run(a,b);
  const board = id => getLeaderboard({ gameKind:"intraday",metric:"net" },{id,leaderboardOptIn:true}).data;
  assert.equal(board(a).myRank,null);
  const done = forfeitMatch(db, {matchId,userId:b,commandKey:key("ff"),now:startedAt+1000});
  assert.equal(done.ok,true);
  assert.equal(board(a).myRank, null);
  assert.equal(board(b).myRank, null);
  assert.equal(board(b).myNet, null);
  db.prepare(`INSERT INTO intraday_sessions
    (id,user_id,idempotency_key,code,trade_date,stock_name,prev_close_cents,stake,status,payout,created_ms,settled_at)
    VALUES ('solo',?,'solo','000001','2026-12-02','测试',1000,1000,'settled',1050,1,datetime('now'))`).run(a);
  assert.equal(board(a).myGameCount,1);
  assert.equal(board(a).myNet,50);
  db.prepare("UPDATE users SET is_bot=1 WHERE id=?").run(a);
  assert.equal(board(a).myRank,null);
});
