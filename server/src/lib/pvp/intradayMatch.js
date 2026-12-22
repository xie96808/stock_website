/**
 * Intraday 1v1. The daily round resolver never sees these rows: they have no
 * round deadline, and disconnects do not forfeit. Only 认输 or the clock does.
 */
import crypto from "node:crypto";
import { researchPool, researchFor } from "./premarket.js";
import { ensureDatasetLoaded } from "../dataset.js";
import { intradayDataDir, readIntradayDay } from "../intraday.js";
import { pickIntradaySession } from "../../../../shared/intraday.js";
import { applyTrade, barCloseCents, createPosition } from "../../../../shared/intraday.js";
import { PVP_RATING_INITIAL, titleForRating } from "../../../../shared/pvpRating.js";
import {
  PVP_INTRADAY_BAR_COUNT,
  PVP_INTRADAY_BAR_MS,
  PVP_INTRADAY_COUNTDOWN_MS,
  PVP_INTRADAY_RESEARCH_MS,
  acceptableTradeBar,
  decideIntradayBotTrade,
  intradayBotStyle,
  intradayClock,
  intradayPlaybackEnd,
  intradayReviewCopy,
  liveIntradayMark,
  replayIntradayPosition,
  revealedBarCount,
  tradeRejectMessage,
} from "../../../../shared/pvpIntraday.js";
import { chargePvpEntry } from "./economy.js";
import { finishMatch } from "./settlement.js";
import { withImmediate } from "./tx.js";
import { INTRADAY_REVIEW_PRICE, pvpIntradayReviewUnlocked } from "./intradayReview.js";

const COMMAND_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let sessionPicker = null;

export function setIntradaySessionPicker(fn) {
  sessionPicker = typeof fn === "function" ? fn : null;
}

function deny(code, message, status) {
  return { ok: false, code, message, status };
}

function entryRejected(code, message, status) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  err.entryRejected = true;
  return err;
}

function validKey(key) {
  return typeof key === "string" && /^[\x21-\x7e]{16,128}$/.test(key);
}

function sha(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function parseSnapshot(match) {
  try {
    const snap = JSON.parse(match?.snapshot_json || "null");
    if (!snap || snap.kind !== "intraday" || !Array.isArray(snap.bars)) return null;
    if (!Number.isInteger(snap.prevCloseCents) || snap.prevCloseCents <= 0) return null;
    return snap;
  } catch {
    return null;
  }
}

function sessionOk(session) {
  if (!session || !Number.isInteger(session.prevCloseCents) || session.prevCloseCents <= 0) return false;
  if (!Array.isArray(session.bars) || session.bars.length !== PVP_INTRADAY_BAR_COUNT) return false;
  return session.bars.every((row) => Array.isArray(row) && Number.isInteger(row[0]) && row[0] > 0 && Number.isInteger(row[1]) && row[1] >= 0);
}

function pickSession() {
  if (sessionPicker) {
    const session = sessionPicker();
    return sessionOk(session) ? session : null;
  }
  let pack;
  const dir = intradayDataDir();
  try {
    pack = researchPool(dir);
  } catch (err) {
    console.error("Missing PvP premarket data:", err.message);
    return null;
  }
  for (let i = 0; i < 8; i += 1) {
    const session = pickIntradaySession(pack.index, Math.random);
    if (!session) break;
    const day = readIntradayDay(dir, session.code, session.date);
    if (!day || day.prev !== session.prevCloseCents) continue;
    const research = researchFor(pack, session.code, session.date, day.prev);
    if (!research) continue;
    const picked = {
      research,
      code: session.code,
      name: session.name || session.code,
      date: session.date,
      prevCloseCents: day.prev,
      bars: day.bars,
    };
    if (sessionOk(picked)) return picked;
  }
  return null;
}

function loadTrades(db, matchId, userId = null) {
  const rows = userId == null
    ? db.prepare(
      `SELECT user_id, seq, bar_index, side, price_cents, source, locked_at
       FROM pvp_intraday_trades WHERE match_id = ? ORDER BY bar_index ASC, seq ASC`
    ).all(matchId)
    : db.prepare(
      `SELECT user_id, seq, bar_index, side, price_cents, source, locked_at
       FROM pvp_intraday_trades WHERE match_id = ? AND user_id = ? ORDER BY bar_index ASC, seq ASC`
    ).all(matchId, userId);
  return rows.map((row) => ({
    userId: row.user_id,
    seq: row.seq,
    index: row.bar_index,
    side: row.side,
    priceCents: row.price_cents,
    source: row.source,
    lockedAt: row.locked_at,
  }));
}

function faceOf(faces, userId, fallback) {
  const face = faces?.[userId] || {};
  return {
    userId: face.userId ?? userId ?? null,
    nickname: face.nickname || fallback,
    avatarId: face.avatarId || 1,
    avatarUrl: face.avatarUrl || null,
    ...(face.avatarFrame ? { avatarFrame: face.avatarFrame } : {}),
    ...(face.pvpEntrance ? { pvpEntrance: face.pvpEntrance } : {}),
    signature: face.signature == null ? "" : String(face.signature),
    title: face.title || null,
    titleName: face.titleName || null,
    iconPath: face.iconPath || null,
    inPlacement: !!face.inPlacement,
    wins: Number(face.wins) || 0,
    losses: Number(face.losses) || 0,
    draws: Number(face.draws) || 0,
    recent: Array.isArray(face.recent) ? face.recent : [],
  };
}

function economyOf(match, now) {
  try {
    const economy = JSON.parse(match.economy_json || "null");
    if (economy && typeof economy === "object") {
      return { entryCost: Number(economy.entryCost) || 0, winReward: Number(economy.winReward) || 0 };
    }
  } catch {
    /* fall through */
  }
  return { entryCost: 20, winReward: 35 };
}

/**
 * Called inside the ready transaction, after both seats are marked ready and
 * rating_before is stored. Charges both entries. started_at is the playback
 * start (after research and countdown), not the moment 准备 completed.
 */
export function startIntradayPlayingInTx(db, { match, players, economy, gate, now }) {
  const session = pickSession();
  if (!session) throw entryRejected("BAD_MARKET", "没能选到有效分时", 503);
  const loaded = ensureDatasetLoaded();
  const snapshot = {
    kind: "intraday",
    research: session.research,
    prevCloseCents: session.prevCloseCents,
    bars: session.bars,
    stockCode: session.code,
    stockName: session.name,
    tradeDate: session.date,
    barMs: PVP_INTRADAY_BAR_MS,
    countdownMs: PVP_INTRADAY_COUNTDOWN_MS,
  };
  const snapshotJson = JSON.stringify(snapshot);
  const startedAt = now + PVP_INTRADAY_RESEARCH_MS + PVP_INTRADAY_COUNTDOWN_MS;
  const started = db.prepare(
    `UPDATE pvp_matches SET
       status = 'playing',
       dataset_version = ?,
       snapshot_json = ?,
       snapshot_sha256 = ?,
       history_length = 0,
       economy_json = ?,
       reward_ymd = ?,
       resolved_rounds = 0,
       revision = revision + 1,
       round_opens_at = NULL,
       round_deadline_at = NULL,
       started_at = ?
     WHERE id = ? AND status = 'waiting_ready'`
  ).run(
    loaded.version,
    snapshotJson,
    sha(snapshotJson),
    JSON.stringify(economy),
    gate.rewardYmd,
    startedAt,
    match.id
  );
  if (started.changes !== 1) throw new Error("pvp intraday start lost the ready row");
  for (const player of players) {
    try {
      chargePvpEntry(db, {
        userId: player.user_id,
        matchId: match.id,
        cost: economy.entryCost,
        economyVersion: economy.economyVersion,
      });
    } catch (err) {
      if (err.code === "INSUFFICIENT_FUNDS") throw entryRejected(err.code, err.message, err.status);
      throw err;
    }
  }
  return { startedAt };
}

function storeCommand(db, { userId, scope, key, hash, resourceId, ack, now }) {
  db.prepare(
    `INSERT INTO pvp_commands (
      user_id, scope, key, payload_hash, resource_id, ack_json, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, scope, key, hash, resourceId, JSON.stringify(ack), now, now + COMMAND_TTL_MS);
}

export function lockIntradayTrade(db, { matchId, userId, side, barIndex, commandKey, now, source = "player" }) {
  try {
    return withImmediate(db, () => lockTradeInTx(db, { matchId, userId, side, barIndex, commandKey, now, source }));
  } catch (err) {
    if (err?.pvpDeny) return deny(err.code, err.message, err.status);
    throw err;
  }
}

function lockTradeInTx(db, { matchId, userId, side, barIndex, commandKey, now, source }) {
  if (!validKey(commandKey)) return deny("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key 须为 16-128 位可见 ASCII", 400);
  if (side !== "buy" && side !== "sell") return deny("BAD_PAYLOAD", "只能买或卖", 400);
  const match = db.prepare(`SELECT * FROM pvp_matches WHERE id = ?`).get(matchId);
  if (!match) return deny("NOT_FOUND", "对局不存在", 404);
  const player = db.prepare(`SELECT * FROM pvp_match_players WHERE match_id = ? AND user_id = ?`).get(matchId, userId);
  if (!player) return deny("NOT_PARTICIPANT", "你不在这局对战里", 403);
  if ((match.mode || "daily") !== "intraday") return deny("NOT_INTRADAY", "这不是分时对战", 409);
  const scope = `intraday-trade:${matchId}`;
  const hash = sha(JSON.stringify({ side, barIndex: Number(barIndex) }));
  const prior = db.prepare(`SELECT * FROM pvp_commands WHERE user_id = ? AND scope = ? AND key = ?`).get(userId, scope, commandKey);
  if (prior) {
    if (prior.payload_hash !== hash) return deny("IDEMPOTENCY_CONFLICT", "这个幂等键已经用于另一个请求", 409);
    return JSON.parse(prior.ack_json);
  }
  if (match.status !== "playing") {
    return deny("MATCH_CLOSED", "对局已结束", 409);
  }
  const snap = parseSnapshot(match);
  if (!snap) return deny("BAD_MARKET", "分时行情无效", 500);
  if (source === "bot") {
    const sameBar = db.prepare(
      `SELECT 1 AS hit FROM pvp_intraday_trades WHERE match_id = ? AND user_id = ? AND bar_index = ?`
    ).get(matchId, userId, barIndex);
    if (sameBar) {
      const revision = match.revision;
      const ack = { ok: true, accepted: false, unchanged: true, revision, side, barIndex };
      storeCommand(db, { userId, scope, key: commandKey, hash, resourceId: matchId, ack, now });
      return ack;
    }
  }
  const window = acceptableTradeBar(barIndex, now, match.started_at, snap.barMs);
  if (!window.ok) return deny("TRADE_REJECTED", tradeRejectMessage(window.reason), 409);
  const price = barCloseCents(snap.bars, window.index);
  if (!Number.isInteger(price)) return deny("BAD_MARKET", "这一分钟没有价格", 500);
  const priorTrades = loadTrades(db, matchId, userId);
  let pos = createPosition(snap.prevCloseCents);
  for (const t of priorTrades) {
    const step = applyTrade(pos, { side: t.side, priceCents: t.priceCents, index: t.index, allowDebt: true });
    if (step.ok) pos = step.pos;
  }
  const applied = applyTrade(pos, { side, priceCents: price, index: window.index, allowDebt: true });
  if (!applied.ok) return deny("TRADE_REJECTED", tradeRejectMessage(applied.reason), 409);
  const seqRow = db.prepare(
    `SELECT COALESCE(MAX(seq), 0) AS m FROM pvp_intraday_trades WHERE match_id = ? AND user_id = ?`
  ).get(matchId, userId);
  const seq = Number(seqRow.m) + 1;
  db.prepare(
    `INSERT INTO pvp_intraday_trades (
      match_id, user_id, seq, bar_index, side, price_cents, source, command_key, payload_hash, locked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(matchId, userId, seq, window.index, side, price, source === "bot" ? "bot" : "player", commandKey, hash, now);
  db.prepare(`UPDATE pvp_matches SET revision = revision + 1 WHERE id = ? AND status = 'playing'`).run(matchId);
  const revision = db.prepare(`SELECT revision FROM pvp_matches WHERE id = ?`).get(matchId).revision;
  const mark = liveIntradayMark(snap.prevCloseCents, snap.bars, priorTrades.concat([{
    side, index: window.index, priceCents: price, seq,
  }]), window.index);
  const ack = {
    ok: true,
    accepted: true,
    side,
    barIndex: window.index,
    priceCents: price,
    revision,
    shares: mark.shares,
    cashCents: mark.cashCents,
    returnRatio: mark.returnRatio,
    canBuy: mark.canBuy,
    canSell: mark.canSell,
  };
  storeCommand(db, { userId, scope, key: commandKey, hash, resourceId: matchId, ack, now });
  return ack;
}

function seatMetrics(snap, trades) {
  const replay = replayIntradayPosition(snap.prevCloseCents, snap.bars, trades);
  return {
    returnPpm: replay.returnPpm,
    mddPpm: replay.mddPpm,
    replay,
  };
}

export function settleIntradayMatch(db, matchId, now) {
  const match = db.prepare(`SELECT * FROM pvp_matches WHERE id = ?`).get(matchId);
  if (!match || match.status !== "playing" || (match.mode || "daily") !== "intraday") {
    return { ok: true, unchanged: true };
  }
  const snap = parseSnapshot(match);
  if (now < intradayPlaybackEnd(match.started_at, snap?.barMs)) return { ok: true, waiting: true };
  if (!snap) {
    return finishMatch(db, { matchId, terminalType: "aborted", reason: "mtm_mismatch", now });
  }
  const players = db.prepare(`SELECT * FROM pvp_match_players WHERE match_id = ? ORDER BY seat ASC`).all(matchId);
  const metrics = {};
  for (const player of players) {
    const trades = loadTrades(db, matchId, player.user_id);
    const seat = seatMetrics(snap, trades);
    metrics[player.user_id] = { returnPpm: seat.returnPpm, mddPpm: seat.mddPpm };
    db.prepare(
      `UPDATE pvp_match_players SET trade_count = ?, valuation_json = ? WHERE match_id = ? AND user_id = ?`
    ).run(
      seat.replay.buyCount + seat.replay.sellCount,
      JSON.stringify({
        tReturn: seat.replay.tReturn,
        holdReturn: seat.replay.holdReturn,
        alpha: seat.replay.alpha,
        buyCount: seat.replay.buyCount,
        sellCount: seat.replay.sellCount,
        mdd: seat.replay.mdd,
      }),
      matchId,
      player.user_id
    );
  }
  return finishMatch(db, {
    matchId,
    terminalType: "completed",
    reason: "completed",
    metrics,
    now,
  });
}

function runBots(db, match, clock, now) {
  const bots = db.prepare(
    `SELECT p.user_id AS user_id, u.username_normalized AS username
     FROM pvp_match_players p
     JOIN users u ON u.id = p.user_id AND u.is_bot = 1
     WHERE p.match_id = ?`
  ).all(match.id);
  let traded = false;
  const snap = parseSnapshot(match);
  if (!snap) return false;
  for (const bot of bots) {
    const trades = loadTrades(db, match.id, bot.user_id);
    if (trades.some((t) => t.index === clock.index)) continue;
    const mark = liveIntradayMark(snap.prevCloseCents, snap.bars, trades, clock.index);
    const closes = [];
    for (let i = 0; i <= clock.index; i += 1) closes.push(snap.bars[i][0]);
    const last = trades.length ? trades[trades.length - 1].index : -999;
    const entry = [...trades].reverse().find((t) => t.side === "buy");
    const side = decideIntradayBotTrade({
      style: intradayBotStyle(bot.username),
      closes,
      index: clock.index,
      shares: mark.shares,
      cashCents: mark.cashCents,
      priceCents: mark.priceCents,
      lastTradeIndex: last,
      entryCents: entry?.priceCents ?? null,
      tradeCount: trades.length,
    });
    if (!side) continue;
    const commandKey = `bot-${match.id}-${clock.index}-${bot.user_id}-${crypto.randomBytes(4).toString("hex")}`;
    const result = lockIntradayTrade(db, {
      matchId: match.id,
      userId: bot.user_id,
      side,
      barIndex: clock.index,
      commandKey,
      now,
      source: "bot",
    });
    if (result?.accepted) traded = true;
  }
  return traded;
}

/**
 * Advance bots and settle due matches. Also returns per-seat live marks so the
 * socket can push opponent return without a full poll.
 */
export function tickIntraday(db, now = Date.now()) {
  const rows = db.prepare(
    `SELECT * FROM pvp_matches WHERE status = 'playing' AND mode = 'intraday'`
  ).all();
  const events = [];
  for (const match of rows) {
    const clock = intradayClock(now, match.started_at, parseSnapshot(match)?.barMs);
    if (clock.phase === "closed") {
      const finished = settleIntradayMatch(db, match.id, now);
      events.push({ matchId: match.id, finished: true, ok: finished?.ok !== false, live: null });
      continue;
    }
    let traded = false;
    if (clock.phase === "play") traded = runBots(db, match, clock, now);
    const fresh = traded
      ? db.prepare(`SELECT * FROM pvp_matches WHERE id = ?`).get(match.id)
      : match;
    if (!fresh || fresh.status !== "playing") {
      events.push({ matchId: match.id, finished: true, traded, live: null });
      continue;
    }
    events.push({
      matchId: match.id,
      finished: false,
      traded,
      live: livePayloads(db, fresh, now),
    });
  }
  return events;
}

export function livePayloads(db, match, now) {
  const snap = parseSnapshot(match);
  if (!snap) return [];
  const clock = intradayClock(now, match.started_at, snap.barMs);
  const index = clock.phase === "play" ? clock.index : -1;
  const players = db.prepare(`SELECT user_id FROM pvp_match_players WHERE match_id = ?`).all(match.id);
  const marks = new Map();
  for (const player of players) {
    const trades = loadTrades(db, match.id, player.user_id);
    marks.set(player.user_id, index < 0
      ? { returnRatio: 0, shares: 1, canBuy: false, canSell: true, priceCents: snap.prevCloseCents }
      : liveIntradayMark(snap.prevCloseCents, snap.bars, trades, index));
  }
  const revealed = index < 0 ? [] : snap.bars.slice(0, index + 1);
  return players.map((player) => {
    const mine = marks.get(player.user_id);
    const opp = [...marks.entries()].find(([id]) => id !== player.user_id);
    return {
      userId: player.user_id,
      payload: {
        t: "intraday.live",
        matchId: match.id,
        serverNow: now,
        startedAt: match.started_at,
        barIndex: index,
        phase: clock.phase,
        prevCloseCents: snap.prevCloseCents,
        bars: revealed,
        myReturn: mine?.returnRatio ?? 0,
        opponentReturn: opp?.[1]?.returnRatio ?? 0,
        shares: mine?.shares ?? 1,
        cashCents: Number.isInteger(mine?.cashCents) ? mine.cashCents : null,
        canBuy: index >= 0 && !!mine?.canBuy,
        canSell: index >= 0 && !!mine?.canSell,
        priceCents: mine?.priceCents ?? null,
        revision: match.revision,
      },
    };
  });
}

function publicTrades(list) {
  return list.map((t) => ({ side: t.side, index: t.index, priceCents: t.priceCents }));
}

function seatBlock(player, face, replay) {
  let valuation = null;
  try { valuation = JSON.parse(player.valuation_json || "null"); } catch { valuation = null; }
  return {
    ...face,
    ready: player.ready_at != null,
    outcome: player.outcome || null,
    returnPpm: player.return_ppm ?? replay?.returnPpm ?? null,
    mddPpm: player.mdd_ppm ?? replay?.mddPpm ?? null,
    coinDelta: player.coin_delta ?? null,
    ratingDelta: player.actual_rating_delta ?? null,
    ratingBefore: player.rating_before ?? null,
    ratingAfter: player.rating_after ?? null,
    tReturn: valuation?.tReturn ?? replay?.tReturn ?? null,
    holdReturn: valuation?.holdReturn ?? replay?.holdReturn ?? null,
    alpha: valuation?.alpha ?? replay?.alpha ?? null,
    buyCount: valuation?.buyCount ?? replay?.buyCount ?? 0,
    sellCount: valuation?.sellCount ?? replay?.sellCount ?? 0,
  };
}

export function buildIntradayView(db, { match, players, viewerId, serverNow, terminalType = null, faces = {} }) {
  const me = players.find((p) => p.user_id === viewerId);
  const opponent = players.find((p) => p.user_id !== viewerId);
  if (!me || !opponent) return null;
  const snap = parseSnapshot(match);
  const settled = match.status === "settled";
  const playing = match.status === "playing";
  const clock = playing ? intradayClock(serverNow, match.started_at, snap?.barMs) : null;
  const revealN = settled
    ? PVP_INTRADAY_BAR_COUNT
    : (playing ? revealedBarCount(serverNow, match.started_at, snap?.barMs) : 0);
  const bars = snap ? snap.bars.slice(0, revealN) : [];
  const mineTrades = snap ? loadTrades(db, match.id, me.user_id) : [];
  const oppTrades = snap && settled ? loadTrades(db, match.id, opponent.user_id) : [];
  const index = clock?.phase === "play" ? clock.index : (settled ? PVP_INTRADAY_BAR_COUNT - 1 : -1);
  const myReplay = snap && (playing || settled)
    ? replayIntradayPosition(snap.prevCloseCents, settled ? snap.bars : bars, mineTrades.filter((t) => index < 0 || t.index <= index))
    : null;
  const oppReplay = snap && settled
    ? replayIntradayPosition(snap.prevCloseCents, snap.bars, oppTrades)
    : (snap && playing && index >= 0
      ? replayIntradayPosition(snap.prevCloseCents, bars, loadTrades(db, match.id, opponent.user_id).filter((t) => t.index <= index))
      : null);
  const myMark = playing && index >= 0 && snap
    ? liveIntradayMark(snap.prevCloseCents, snap.bars, mineTrades, index)
    : null;
  const mineFace = faceOf(faces, viewerId, "我");
  const oppFace = faceOf(faces, opponent.user_id, "对手");
  const meSeat = seatBlock(me, mineFace, settled ? myReplay : null);
  const oppSeat = seatBlock(opponent, oppFace, settled ? oppReplay : null);
  if (playing) {
    meSeat.returnRatio = myMark?.returnRatio ?? 0;
    meSeat.shares = myMark?.shares ?? 1;
    meSeat.cashCents = myMark?.cashCents ?? null;
    meSeat.canBuy = !!myMark?.canBuy && clock.phase === "play";
    meSeat.canSell = !!myMark?.canSell && clock.phase === "play";
    meSeat.trades = publicTrades(mineTrades.filter((t) => index < 0 || t.index <= Math.max(index, 0)));
    oppSeat.returnRatio = oppReplay?.tReturn ?? 0;
  }
  const view = {
    matchId: match.id,
    mode: "intraday",
    status: match.status,
    revision: match.revision ?? 0,
    serverNow,
    startedAt: match.started_at ?? null,
    research: playing ? snap?.research : undefined,
    countdownMs: snap?.countdownMs ?? PVP_INTRADAY_COUNTDOWN_MS,
    barMs: snap?.barMs ?? PVP_INTRADAY_BAR_MS,
    barCount: PVP_INTRADAY_BAR_COUNT,
    barIndex: index,
    phase: clock?.phase || (settled ? "closed" : null),
    economy: economyOf(match, serverNow),
    me: meSeat,
    opponent: oppSeat,
    market: snap && revealN > 0 ? { prevCloseCents: snap.prevCloseCents, bars } : (
      snap && playing ? { prevCloseCents: snap.prevCloseCents, bars: [] } : null
    ),
  };
  if (match.status === "waiting_ready") {
    view.readyDeadlineAt = match.ready_deadline_at ?? null;
    view.me.ready = me.ready_at != null;
    view.opponent.ready = opponent.ready_at != null;
  }
  if (match.status === "settled" || match.status === "aborted") {
    view.terminal = { type: terminalType, reason: match.terminal_reason || null };
    view.opponent.userId = opponent.user_id;
  }
  if (settled && snap) {
    view.identity = {
      stockCode: snap.stockCode,
      stockName: snap.stockName,
      tradeDate: snap.tradeDate,
      periodStart: snap.tradeDate,
      periodEnd: snap.tradeDate,
    };
    view.me.trades = publicTrades(mineTrades);
    view.opponent.trades = publicTrades(oppTrades);
    view.market = { prevCloseCents: snap.prevCloseCents, bars: snap.bars };
    const review = intradayReviewCopy({
      name: snap.stockName,
      code: snap.stockCode,
      date: snap.tradeDate,
      bars: snap.bars,
      prevCloseCents: snap.prevCloseCents,
      meTrades: mineTrades,
      outcome: me.outcome,
      reason: match.terminal_reason,
      meReturn: myReplay?.tReturn,
      oppReturn: oppReplay?.tReturn,
      meMdd: myReplay?.mdd,
      oppMdd: oppReplay?.mdd,
    });
    view.review = { trend: review.trend, verdict: review.verdict, theory: review.theory };
    view.theory = review.plan;
    view.deepReview = {
      unlocked: pvpIntradayReviewUnlocked(db, match.id, viewerId),
      price: INTRADAY_REVIEW_PRICE,
    };
    view.compare = {
      holdReturn: myReplay?.holdReturn ?? null,
      me: {
        tReturn: myReplay?.tReturn ?? null,
        alpha: myReplay?.alpha ?? null,
        mdd: myReplay?.mdd ?? null,
        buyCount: myReplay?.buyCount ?? 0,
        sellCount: myReplay?.sellCount ?? 0,
      },
      opponent: {
        tReturn: oppReplay?.tReturn ?? null,
        alpha: oppReplay?.alpha ?? null,
        mdd: oppReplay?.mdd ?? null,
        buyCount: oppReplay?.buyCount ?? 0,
        sellCount: oppReplay?.sellCount ?? 0,
      },
    };
  }
  if (Number.isFinite(Number(me.rating_after))) {
    const games = db.prepare(`SELECT games FROM pvp_ratings WHERE user_id = ?`).get(viewerId);
    const title = titleForRating(Number(me.rating_after), Number(games?.games) || 0);
    view.me.ratingTitle = title.inPlacement ? `${title.name} · 定级中` : title.name;
    view.me.rating = Number(me.rating_after);
    view.me.pointsToNext = title.pointsToNext;
    view.me.inPlacement = title.inPlacement;
  } else if (me.rating_before != null) {
    view.me.rating = Number(me.rating_before);
  } else {
    view.me.rating = PVP_RATING_INITIAL;
  }
  return view;
}
