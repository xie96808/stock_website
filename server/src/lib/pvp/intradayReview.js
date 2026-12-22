/**
 * 分时对战深度复盘解锁：每名玩家每局一次，20 币。只记账，不改结算与榜单。
 */
import { openDb } from "../../db/connection.js";
import { getJiuCoinBalance, insertJiuCoinLedger } from "../jiuCoin.js";
import { withImmediate } from "./tx.js";
import { INTRADAY_REVIEW_PRICE } from "../../../../shared/intradayReview.js";

export { INTRADAY_REVIEW_PRICE };

export const PVP_INTRADAY_REVIEW_REASON = "pvp_intraday_review_purchase";

function participant(db, matchId, userId) {
  const match = db.prepare(`SELECT * FROM pvp_matches WHERE id = ?`).get(String(matchId || ""));
  if (!match) return null;
  const player = db
    .prepare(`SELECT user_id FROM pvp_match_players WHERE match_id = ? AND user_id = ?`)
    .get(match.id, userId);
  if (!player) return null;
  return match;
}

function tradeCount(db, matchId, userId) {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM pvp_intraday_trades WHERE match_id = ? AND user_id = ?`)
    .get(matchId, userId);
  return Number(row?.n) || 0;
}

export function pvpIntradayReviewUnlocked(db, matchId, userId) {
  const row = db
    .prepare(`SELECT match_id FROM pvp_intraday_reviews WHERE match_id = ? AND user_id = ?`)
    .get(String(matchId || ""), userId);
  return !!row;
}

export function unlockPvpIntradayReview(userId, matchId, db = openDb()) {
  const match = participant(db, matchId, userId);
  if (!match) {
    return { error: { status: 404, code: "NOT_FOUND", message: "对局不存在" } };
  }
  if ((match.mode || "daily") !== "intraday") {
    return { error: { status: 409, code: "NOT_INTRADAY", message: "这不是分时对战" } };
  }
  if (match.status !== "settled") {
    return { error: { status: 409, code: "NOT_SETTLED", message: "对局还没结算" } };
  }
  if (tradeCount(db, match.id, userId) < 1) {
    return { error: { status: 422, code: "NO_TRADES", message: "这局没有买卖，不能复盘" } };
  }

  try {
    const out = withImmediate(db, () => {
      const existing = db
        .prepare(`SELECT match_id FROM pvp_intraday_reviews WHERE match_id = ? AND user_id = ?`)
        .get(match.id, userId);
      const balance = getJiuCoinBalance(userId, db);
      if (existing) {
        return { unlocked: true, alreadyUnlocked: true, balance, price: INTRADAY_REVIEW_PRICE };
      }
      if (balance < INTRADAY_REVIEW_PRICE) {
        return { insufficient: true, balance };
      }
      const after = balance - INTRADAY_REVIEW_PRICE;
      db.prepare(
        `INSERT INTO pvp_intraday_reviews (match_id, user_id, price) VALUES (?, ?, ?)`
      ).run(match.id, userId, INTRADAY_REVIEW_PRICE);
      insertJiuCoinLedger(db, {
        userId,
        delta: -INTRADAY_REVIEW_PRICE,
        balanceAfter: after,
        reason: PVP_INTRADAY_REVIEW_REASON,
        refType: "pvp_match",
        refId: match.id,
        meta: { price: INTRADAY_REVIEW_PRICE },
      });
      db.prepare(`UPDATE users SET jiu_coin_balance = ?, updated_at = datetime('now') WHERE id = ?`).run(after, userId);
      return { unlocked: true, alreadyUnlocked: false, balance: after, price: INTRADAY_REVIEW_PRICE };
    });
    if (out.insufficient) {
      return {
        error: {
          status: 402,
          code: "INSUFFICIENT_FUNDS",
          message: "余额不足",
          details: { balance: out.balance, required: INTRADAY_REVIEW_PRICE },
        },
      };
    }
    return { status: 200, data: out };
  } catch (e) {
    if (String(e.message || "").includes("UNIQUE")) {
      if (pvpIntradayReviewUnlocked(db, match.id, userId)) {
        return {
          status: 200,
          data: {
            unlocked: true,
            alreadyUnlocked: true,
            balance: getJiuCoinBalance(userId, db),
            price: INTRADAY_REVIEW_PRICE,
          },
        };
      }
    }
    throw e;
  }
}
