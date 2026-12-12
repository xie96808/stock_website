/**
 * 分时做 T：扣 20 韭币开局，并记下监控行。
 * 不写 game_sessions，因此不会挡住进行中的每日挑战，也不会进龙虎榜或「我的战绩」。
 * 结算由网页在收盘时上报，这里按 shared 规则重算后落库。上线前的旧扣费不回补。
 */
import crypto from "node:crypto";
import { openDb } from "../db/connection.js";
import { deductGameCreate, getJiuCoinBalance } from "./jiuCoin.js";
import {
  INTRADAY_CREATE_COST,
  replayIntradaySettlement,
  returnBps,
} from "../../../shared/intraday.js";

export { INTRADAY_CREATE_COST };

function refIdFor(idempotencyKey) {
  return `intraday:${idempotencyKey}`;
}

function readCharge(db, refId) {
  return db
    .prepare(
      `SELECT user_id FROM jiu_coin_ledger
       WHERE reason = 'game_create' AND ref_type = 'game' AND ref_id = ?`
    )
    .get(refId);
}

function readSessionByRef(db, refId) {
  return db.prepare(`SELECT id FROM intraday_sessions WHERE ref_id = ?`).get(refId);
}

function readSession(db, id) {
  return db.prepare(`SELECT * FROM intraday_sessions WHERE id = ?`).get(id);
}

function chargeData(balance, { replay, sessionId }) {
  const data = {
    cost: INTRADAY_CREATE_COST,
    balance,
    replay: !!replay,
  };
  if (sessionId) data.sessionId = Number(sessionId);
  return data;
}

function insertSession(db, userId, idempotencyKey, refId) {
  const info = db.prepare(
    `INSERT INTO intraday_sessions (user_id, idempotency_key, ref_id, cost, status, started_at)
     VALUES (?, ?, ?, ?, 'open', ?)`
  ).run(userId, idempotencyKey, refId, INTRADAY_CREATE_COST, new Date().toISOString());
  return Number(info.lastInsertRowid);
}

export function chargeIntradayCreate(userId, idempotencyKey, db = openDb()) {
  const refId = refIdFor(idempotencyKey);
  const existing = readCharge(db, refId);
  if (existing) {
    if (Number(existing.user_id) !== Number(userId)) {
      return { error: { status: 409, code: "IDEMPOTENCY_CONFLICT", message: "幂等冲突" } };
    }
    return {
      status: 200,
      data: chargeData(getJiuCoinBalance(userId, db), {
        replay: true,
        sessionId: readSessionByRef(db, refId)?.id,
      }),
    };
  }
  try {
    const result = db.transaction(() => {
      const charged = deductGameCreate(userId, refId, db, INTRADAY_CREATE_COST);
      if (charged.unchanged) {
        return { charged, sessionId: readSessionByRef(db, refId)?.id ?? null };
      }
      return { charged, sessionId: insertSession(db, userId, idempotencyKey, refId) };
    })();
    return {
      status: result.charged.unchanged ? 200 : 201,
      data: chargeData(result.charged.balance, {
        replay: !!result.charged.unchanged,
        sessionId: result.sessionId,
      }),
    };
  } catch (e) {
    if (e.code === "INSUFFICIENT_FUNDS") {
      return {
        error: {
          status: 402,
          code: "INSUFFICIENT_FUNDS",
          message: e.message || "韭币不足，无法创建云端对局",
          details: { balance: e.balance ?? null, required: e.required ?? INTRADAY_CREATE_COST },
        },
      };
    }
    if (String(e.message || "").includes("UNIQUE")) {
      const again = readCharge(db, refId);
      if (again && Number(again.user_id) === Number(userId)) {
        return {
          status: 200,
          data: chargeData(getJiuCoinBalance(userId, db), {
            replay: true,
            sessionId: readSessionByRef(db, refId)?.id,
          }),
        };
      }
      return { error: { status: 409, code: "IDEMPOTENCY_CONFLICT", message: "幂等冲突" } };
    }
    throw e;
  }
}

function payloadHash(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body), "utf8").digest("hex");
}

function normalizeSettlement(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const stockCode = body.stockCode;
  const tradeDate = body.tradeDate;
  if (typeof stockCode !== "string" || !/^\d{6}$/.test(stockCode)) return null;
  if (typeof tradeDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) return null;
  const month = Number(tradeDate.slice(5, 7));
  const day = Number(tradeDate.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return {
    stockCode,
    tradeDate,
    prevCloseCents: body.prevCloseCents,
    closeCents: body.closeCents,
    trades: body.trades,
  };
}

function settlementPublic(row, replay) {
  return {
    replay: !!replay,
    sessionId: row.id,
    tradeCount: row.trade_count,
    buyCount: row.buy_count,
    sellCount: row.sell_count,
    tReturn: row.t_return_bps / 10000,
    holdReturn: row.hold_return_bps / 10000,
    alpha: row.alpha_bps / 10000,
    beatHold: row.alpha_bps > 0,
  };
}

function invalidSettlement(reason) {
  return {
    error: {
      status: 400,
      code: "INVALID_SETTLEMENT",
      message: "结算内容无效",
      details: { reason },
    },
  };
}

/**
 * 记下一次已经扣过费的分时做 T 结算。同一正文重复上报视为重放；不同正文不覆盖第一次。
 * 收益一律由 replayIntradaySettlement 重算，忽略客户端附带的收益率。
 */
export function settleIntradaySession(userId, sessionId, body, db = openDb()) {
  const id = Number(sessionId);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: { status: 404, code: "NOT_FOUND", message: "对局不存在" } };
  }
  const row = readSession(db, id);
  if (!row || Number(row.user_id) !== Number(userId)) {
    return { error: { status: 404, code: "NOT_FOUND", message: "对局不存在" } };
  }
  const normalized = normalizeSettlement(body);
  if (!normalized) return invalidSettlement("body");
  const replayed = replayIntradaySettlement(normalized);
  if (!replayed.ok) return invalidSettlement(replayed.reason);
  const canonical = {
    stockCode: normalized.stockCode,
    tradeDate: normalized.tradeDate,
    prevCloseCents: normalized.prevCloseCents,
    closeCents: normalized.closeCents,
    trades: normalized.trades.map((trade) => ({
      side: trade.side,
      priceCents: trade.priceCents,
      index: trade.index,
    })),
  };
  const hash = payloadHash(canonical);
  if (row.status === "settled") {
    if (row.payload_hash === hash) return { status: 200, data: settlementPublic(row, true) };
    return { error: { status: 409, code: "SETTLEMENT_CONFLICT", message: "这局结算已经记过" } };
  }
  const tBps = returnBps(replayed.result.tReturn);
  const hBps = returnBps(replayed.result.holdReturn);
  const aBps = returnBps(replayed.result.alpha);
  const wrote = db.prepare(
    `UPDATE intraday_sessions SET
       status = 'settled',
       settled_at = ?,
       stock_code = ?,
       trade_date = ?,
       prev_close_cents = ?,
       close_cents = ?,
       start_cents = ?,
       end_cents = ?,
       hold_end_cents = ?,
       trade_count = ?,
       buy_count = ?,
       sell_count = ?,
       t_return_bps = ?,
       hold_return_bps = ?,
       alpha_bps = ?,
       payload_hash = ?
     WHERE id = ? AND user_id = ? AND status = 'open'`
  ).run(
    new Date().toISOString(),
    canonical.stockCode,
    canonical.tradeDate,
    normalized.prevCloseCents,
    normalized.closeCents,
    replayed.result.start,
    replayed.result.end,
    replayed.result.holdEnd,
    replayed.tradeCount,
    replayed.buyCount,
    replayed.sellCount,
    tBps,
    hBps,
    aBps,
    hash,
    id,
    userId,
  );
  const saved = readSession(db, id);
  if (wrote.changes === 1) return { status: 200, data: settlementPublic(saved, false) };
  if (saved && saved.status === "settled" && saved.payload_hash === hash) {
    return { status: 200, data: settlementPublic(saved, true) };
  }
  return { error: { status: 409, code: "SETTLEMENT_CONFLICT", message: "这局结算已经记过" } };
}
