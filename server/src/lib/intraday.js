/**
 * 韭币局（分时）— escrow on create, payout on settle, forfeit on leave.
 * The stake maths is shared/stake.js stakeSettlement. The return plugged in is
 * the mode's settled 做 T return (close vs start), never the alpha vs holding.
 * The server replays trades against the minute file. A retry cannot pay twice.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { openDb } from "../db/connection.js";
import { getJiuCoinBalance, insertJiuCoinLedger } from "./jiuCoin.js";
import { challengeNow } from "./dailyChallenge.js";
import {
  isValidIntradayStake,
  intradayStakeForLeverage,
  INTRADAY_BASE_STAKE,
  INTRADAY_LEVERAGES,
} from "../../../shared/stake.js";
import {
  INTRADAY_BAR_COUNT,
  applyTrade,
  barCloseCents,
  createPosition,
  intradayCoinSettlement,
  intradayReturnPpm,
  pickIntradaySession,
  settleIntraday,
} from "../../../shared/intraday.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/**
 * Minute files shipped inside the API package.
 * `src/lib` → `../../data/intraday` is `/srv/stock-website/api/data/intraday`
 * after deploy-api-release.sh rsyncs `server/` onto the API working directory.
 * `../../../data/intraday` would be `/srv/stock-website/data/intraday`, which is not deployed.
 */
export function intradayPackagedDataDir() {
  return path.resolve(__dirname, "../../data/intraday");
}

/** Repo checkout copy. Used only when this process is not running from a packaged API tree. */
function intradayCheckoutDataDir() {
  return path.resolve(__dirname, "../../../data/intraday");
}

function dirHasIndex(dir) {
  try {
    return fs.existsSync(path.join(dir, "index.json"));
  } catch {
    return false;
  }
}

/** Open sessions older than this forfeit instead of paying. Playback is ~30s. */
export const INTRADAY_SETTLE_WINDOW_MS = 10 * 60 * 1000;

let indexCache = { dir: "", mtime: 0, index: null };

export function intradayDataDir() {
  if (process.env.INTRADAY_DATA_DIR) return process.env.INTRADAY_DATA_DIR;
  const packaged = intradayPackagedDataDir();
  if (dirHasIndex(packaged)) return packaged;
  return intradayCheckoutDataDir();
}

function wholeNumber(raw) {
  if (typeof raw === "string" && /^\d+$/.test(raw)) return Number(raw);
  return raw;
}

export function parseIntradayStake(raw, leverageRaw) {
  const invalid = {
    error: {
      status: 400,
      code: "INVALID_STAKE",
      message: `分时局固定投入 ${INTRADAY_BASE_STAKE} 韭币，杠杆只能是 ${INTRADAY_LEVERAGES.join("、")} 倍`,
      details: {
        base: INTRADAY_BASE_STAKE,
        leverages: INTRADAY_LEVERAGES,
        stakes: INTRADAY_LEVERAGES.map((n) => INTRADAY_BASE_STAKE * n),
      },
    },
  };
  let stake = raw == null || raw === "" ? null : wholeNumber(raw);
  const leverage = leverageRaw == null || leverageRaw === "" ? null : wholeNumber(leverageRaw);
  if (leverage != null) {
    const fromLev = intradayStakeForLeverage(leverage);
    if (fromLev == null) return invalid;
    if (stake == null) stake = fromLev;
    else if (Number(stake) !== fromLev) return invalid;
  }
  if (!isValidIntradayStake(stake)) return invalid;
  return { stake };
}

function readIndex(dir) {
  const file = path.join(dir, "index.json");
  const st = fs.statSync(file);
  if (indexCache.dir === dir && indexCache.mtime === st.mtimeMs && indexCache.index) return indexCache.index;
  const index = JSON.parse(fs.readFileSync(file, "utf8"));
  indexCache = { dir, mtime: st.mtimeMs, index };
  return index;
}

export function readIntradayDay(dir, code, date) {
  if (!/^\d{6}$/.test(String(code || "")) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return null;
  const root = path.resolve(dir);
  const file = path.resolve(root, "b", `${code}.json`);
  if (!file.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(file)) return null;
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  const day = json.days && json.days[date];
  if (!day || !Array.isArray(day.bars) || day.bars.length !== INTRADAY_BAR_COUNT) return null;
  if (!Number.isInteger(day.prev) || day.prev <= 0) return null;
  return { prev: day.prev, bars: day.bars };
}

function assignRound(dir) {
  let index;
  try {
    index = readIndex(dir);
  } catch {
    return null;
  }
  for (let i = 0; i < 8; i += 1) {
    const session = pickIntradaySession(index, Math.random);
    if (!session) break;
    const day = readIntradayDay(dir, session.code, session.date);
    if (day && day.prev === session.prevCloseCents) return session;
  }
  return null;
}

function rowByKey(db, userId, key) {
  return db.prepare(
    `SELECT * FROM intraday_sessions WHERE user_id = ? AND idempotency_key = ?`
  ).get(userId, key);
}

function rowById(db, id) {
  return db.prepare(`SELECT * FROM intraday_sessions WHERE id = ?`).get(id);
}

function moneyOf(row) {
  return {
    stake: row.stake,
    profit: row.profit,
    fee: row.fee,
    payout: row.payout,
    net: (row.payout ?? 0) - row.stake,
    returnPpm: row.return_ppm,
  };
}

function createPayload(row, balance, replay) {
  return {
    id: row.id,
    stake: row.stake,
    balance,
    replay: !!replay,
    code: row.code,
    date: row.trade_date,
    prevCloseCents: row.prev_close_cents,
    status: row.status,
  };
}

function settledPayload(row, balance, replay, result) {
  const money = row.status === "settled" ? moneyOf(row) : {
    stake: row.stake,
    profit: -row.stake,
    fee: 0,
    payout: 0,
    net: -row.stake,
    returnPpm: null,
  };
  return {
    id: row.id,
    status: row.status,
    replay: !!replay,
    balance,
    name: row.stock_name,
    code: row.code,
    date: row.trade_date,
    prevCloseCents: row.prev_close_cents,
    ...money,
    ...(result ? {
      tReturn: result.tReturn,
      holdReturn: result.holdReturn,
      alpha: result.alpha,
    } : {}),
  };
}

function insufficient(balance, stake) {
  const err = new Error("韭币不足，无法投入这么多");
  err.code = "INSUFFICIENT_FUNDS";
  err.balance = balance;
  err.required = stake;
  return err;
}

export function peekIntradayCreate(userId, idempotencyKey, stake, db = openDb()) {
  const row = rowByKey(db, userId, idempotencyKey);
  if (!row) return null;
  if (stake != null && Number(stake) !== Number(row.stake)) {
    return { error: { status: 409, code: "IDEMPOTENCY_CONFLICT", message: "幂等冲突" } };
  }
  return {
    status: 200,
    data: createPayload(row, getJiuCoinBalance(userId, db), true),
  };
}

export function createIntradaySession(userId, idempotencyKey, stake, db = openDb()) {
  const replay = peekIntradayCreate(userId, idempotencyKey, stake, db);
  if (replay) return replay;
  const round = assignRound(intradayDataDir());
  if (!round) {
    return { error: { status: 503, code: "INTRADAY_UNAVAILABLE", message: "分时数据暂时不可用" } };
  }
  const id = crypto.randomUUID();
  const now = challengeNow().getTime();
  try {
    const result = db.transaction(() => {
      const again = rowByKey(db, userId, idempotencyKey);
      if (again) return { replay: again };
      const cur = getJiuCoinBalance(userId, db);
      if (cur < stake) throw insufficient(cur, stake);
      const next = cur - stake;
      insertJiuCoinLedger(db, {
        userId,
        delta: -stake,
        balanceAfter: next,
        reason: "intraday_escrow",
        refType: "intraday",
        refId: id,
        meta: { stake },
      });
      db.prepare(`UPDATE users SET jiu_coin_balance = ?, updated_at = datetime('now') WHERE id = ?`).run(next, userId);
      db.prepare(
        `INSERT INTO intraday_sessions (
          id, user_id, idempotency_key, code, trade_date, stock_name, prev_close_cents, stake, created_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, userId, idempotencyKey, round.code, round.date, round.name, round.prevCloseCents, stake, now);
      return { balance: next };
    })();
    if (result.replay) {
      return { status: 200, data: createPayload(result.replay, getJiuCoinBalance(userId, db), true) };
    }
    const row = rowById(db, id);
    return { status: 201, data: createPayload(row, result.balance, false) };
  } catch (e) {
    if (e.code === "INSUFFICIENT_FUNDS") {
      return {
        error: {
          status: 402,
          code: "INSUFFICIENT_FUNDS",
          message: e.message,
          details: { balance: e.balance ?? null, required: e.required ?? stake },
        },
      };
    }
    if (String(e.message || "").includes("UNIQUE")) {
      const again = rowByKey(db, userId, idempotencyKey);
      if (again) return { status: 200, data: createPayload(again, getJiuCoinBalance(userId, db), true) };
      return { error: { status: 409, code: "IDEMPOTENCY_CONFLICT", message: "幂等冲突" } };
    }
    throw e;
  }
}

export function parseIntradayTrades(body) {
  const trades = body && body.trades;
  if (!Array.isArray(trades)) {
    return { error: { status: 400, code: "INVALID_TRADES", message: "缺少买卖记录" } };
  }
  if (trades.length > 400) {
    return { error: { status: 400, code: "INVALID_TRADES", message: "买卖记录太多" } };
  }
  const out = [];
  for (const t of trades) {
    if (!t || (t.side !== "buy" && t.side !== "sell") || !Number.isInteger(t.index)) {
      return { error: { status: 400, code: "INVALID_TRADES", message: "买卖记录无效" } };
    }
    if (t.index < 0 || t.index >= INTRADAY_BAR_COUNT) {
      return { error: { status: 400, code: "INVALID_TRADES", message: "买卖记录无效" } };
    }
    if (out.length && t.index < out[out.length - 1].index) {
      return { error: { status: 400, code: "INVALID_TRADES", message: "买卖记录无效" } };
    }
    out.push({ side: t.side, index: t.index });
  }
  return { trades: out };
}

function replayTrades(row, trades) {
  const day = row.archive_bars
    ? {prev:row.prev_close_cents, bars:JSON.parse(row.archive_bars)}
    : readIntradayDay(intradayDataDir(), row.code, row.trade_date);
  if (!day || day.prev !== row.prev_close_cents) return { missing: true };
  let pos = createPosition(row.prev_close_cents);
  for (const t of trades) {
    const price = barCloseCents(day.bars, t.index);
    const next = applyTrade(pos, { side: t.side, priceCents: price, index: t.index });
    if (!next.ok) return { rejected: true };
    pos = next.pos;
  }
  const close = barCloseCents(day.bars, day.bars.length - 1);
  const result = settleIntraday(pos, close);
  return { result, ppm: intradayReturnPpm(result.tReturn), bars: day.bars, pos };
}

// This read path never creates a session, invokes settlement, or moves coins.
export function archiveIntraday(userId, id, db = openDb()) {
  const row = db.prepare("SELECT * FROM intraday_sessions WHERE id=? AND user_id=? AND status='settled'").get(id,userId);
  if (!row) return {error:{status:404,code:"NOT_FOUND",message:"没有这局已结算的分时战绩"}};
  let replay;
  try {
    const { trades } = parseIntradayTrades({ trades: JSON.parse(row.trades_json) });
    if (trades) replay = replayTrades(row, trades);
  } catch { /* A removed or corrupt historical pack is not a valid replay. */ }
  if (!replay?.result || replay.ppm !== row.return_ppm || replay.bars.length !== INTRADAY_BAR_COUNT) {
    return {error:{status:409,code:"HISTORY_UNAVAILABLE",message:"历史行情缺失或与原结算不符，暂时无法回看"}};
  }
  const unlocked = !!db.prepare("SELECT 1 FROM intraday_reviews WHERE session_id=? AND user_id=?").get(id,userId);
  return {status:200,data:{
    ...settledPayload(row, getJiuCoinBalance(userId,db), true, replay.result),
    bars: replay.bars, pos: replay.pos, unlocked,
  }};
}

function owned(row, userId) {
  return row && Number(row.user_id) === Number(userId);
}

export function settleIntradaySession(userId, sessionId, trades, db = openDb()) {
  const existing = rowById(db, sessionId);
  if (!owned(existing, userId)) {
    return { error: { status: 404, code: "NOT_FOUND", message: "没有这一局" } };
  }
  if (existing.status === "settled") {
    let result = null;
    const replayed = replayTrades(existing, safeStoredTrades(existing));
    if (replayed.result) result = replayed.result;
    return {
      status: 200,
      data: settledPayload(existing, getJiuCoinBalance(userId, db), true, result),
    };
  }
  if (existing.status === "forfeited") {
    return { error: { status: 409, code: "SESSION_CLOSED", message: "这一局已经结束，投入不退" } };
  }
  const now = challengeNow().getTime();
  if (now - Number(existing.created_ms) > INTRADAY_SETTLE_WINDOW_MS) {
    return forfeitIntradaySession(userId, sessionId, db, { expired: true });
  }
  const replayed = replayTrades(existing, trades);
  if (replayed.missing) {
    return { error: { status: 503, code: "INTRADAY_UNAVAILABLE", message: "分时数据暂时不可用" } };
  }
  if (replayed.rejected) {
    return { error: { status: 400, code: "INVALID_TRADES", message: "这笔买卖按规则做不了" } };
  }
  const money = intradayCoinSettlement(existing.stake, replayed.result.tReturn);
  try {
    const paid = db.transaction(() => {
      const info = db.prepare(
        `UPDATE intraday_sessions
         SET status = 'settled', archive_bars = ?, trades_json = ?, return_ppm = ?, profit = ?, fee = ?, payout = ?, settled_at = datetime('now')
         WHERE id = ? AND user_id = ? AND status = 'open'`
      ).run(JSON.stringify(replayed.bars), JSON.stringify(trades), replayed.ppm, money.profit, money.fee, money.payout, sessionId, userId);
      if (info.changes !== 1) return { raced: true };
      if (money.payout > 0) {
        const cur = getJiuCoinBalance(userId, db);
        const next = cur + money.payout;
        insertJiuCoinLedger(db, {
          userId,
          delta: money.payout,
          balanceAfter: next,
          reason: "intraday_payout",
          refType: "intraday",
          refId: sessionId,
          meta: { stake: money.stake, profit: money.profit, fee: money.fee, returnPpm: replayed.ppm },
        });
        db.prepare(`UPDATE users SET jiu_coin_balance = ?, updated_at = datetime('now') WHERE id = ?`).run(next, userId);
        return { balance: next };
      }
      return { balance: getJiuCoinBalance(userId, db) };
    })();
    if (paid.raced) {
      const row = rowById(db, sessionId);
      if (row && row.status === "settled") {
        return { status: 200, data: settledPayload(row, getJiuCoinBalance(userId, db), true, replayed.result) };
      }
      return { error: { status: 409, code: "SESSION_CLOSED", message: "这一局已经结束，投入不退" } };
    }
    const row = rowById(db, sessionId);
    return { status: 200, data: settledPayload(row, paid.balance, false, replayed.result) };
  } catch (e) {
    if (String(e.message || "").includes("UNIQUE")) {
      const row = rowById(db, sessionId);
      if (row && row.status === "settled") {
        return { status: 200, data: settledPayload(row, getJiuCoinBalance(userId, db), true, replayed.result) };
      }
    }
    throw e;
  }
}

function safeStoredTrades(row) {
  try {
    const parsed = JSON.parse(row.trades_json || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function forfeitIntradaySession(userId, sessionId, db = openDb(), { expired = false } = {}) {
  const existing = rowById(db, sessionId);
  if (!owned(existing, userId)) {
    return { error: { status: 404, code: "NOT_FOUND", message: "没有这一局" } };
  }
  if (existing.status === "settled") {
    return { error: { status: 409, code: "SESSION_CLOSED", message: "这一局已经结算" } };
  }
  if (existing.status === "forfeited") {
    return {
      status: 200,
      data: settledPayload(existing, getJiuCoinBalance(userId, db), true, null),
    };
  }
  const info = db.prepare(
    `UPDATE intraday_sessions
     SET status = 'forfeited', profit = -stake, fee = 0, payout = 0, settled_at = datetime('now')
     WHERE id = ? AND user_id = ? AND status = 'open'`
  ).run(sessionId, userId);
  const row = rowById(db, sessionId);
  if (info.changes !== 1 && row && row.status === "settled") {
    return { error: { status: 409, code: "SESSION_CLOSED", message: "这一局已经结算" } };
  }
  if (expired) {
    return { error: { status: 409, code: "SESSION_EXPIRED", message: "这一局已经关闭，投入不退" } };
  }
  return {
    status: 200,
    data: settledPayload(row, getJiuCoinBalance(userId, db), false, null),
  };
}
