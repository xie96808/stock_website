/**
 * 分时做 T create charge.
 * Same ledger reason as other modes (game_create) and the same insufficient-funds error.
 * No game_sessions row: it must not block an in-progress daily game, and it is not a leaderboard entry.
 */
import { openDb } from "../db/connection.js";
import { deductGameCreate, getJiuCoinBalance } from "./jiuCoin.js";
import { INTRADAY_CREATE_COST } from "../../../shared/intraday.js";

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

export function chargeIntradayCreate(userId, idempotencyKey, db = openDb()) {
  const refId = refIdFor(idempotencyKey);
  const existing = readCharge(db, refId);
  if (existing) {
    if (Number(existing.user_id) !== Number(userId)) {
      return { error: { status: 409, code: "IDEMPOTENCY_CONFLICT", message: "幂等冲突" } };
    }
    return {
      status: 200,
      data: {
        cost: INTRADAY_CREATE_COST,
        balance: getJiuCoinBalance(userId, db),
        replay: true,
      },
    };
  }
  try {
    const result = db.transaction(() => deductGameCreate(userId, refId, db, INTRADAY_CREATE_COST))();
    return {
      status: result.unchanged ? 200 : 201,
      data: {
        cost: INTRADAY_CREATE_COST,
        balance: result.balance,
        replay: !!result.unchanged,
      },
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
          data: {
            cost: INTRADAY_CREATE_COST,
            balance: getJiuCoinBalance(userId, db),
            replay: true,
          },
        };
      }
      return { error: { status: 409, code: "IDEMPOTENCY_CONFLICT", message: "幂等冲突" } };
    }
    throw e;
  }
}
