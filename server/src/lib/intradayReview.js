/**
 * 分时局深度复盘解锁：每局一次，20 币。只记账，不改结算与榜单。
 */
import { archiveIntraday } from "./intraday.js";
import { openDb } from "../db/connection.js";
import { getJiuCoinBalance, insertJiuCoinLedger } from "./jiuCoin.js";
import { withImmediate } from "./pvp/tx.js";
import { INTRADAY_REVIEW_PRICE } from "../../../shared/intradayReview.js";

export { INTRADAY_REVIEW_PRICE };

function storedTrades(row) {
  try {
    const parsed = JSON.parse(row.trades_json || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function owned(row, userId) {
  return row && Number(row.user_id) === Number(userId);
}

export function unlockIntradayReview(userId, sessionId, db = openDb()) {
  const row = db.prepare(`SELECT * FROM intraday_sessions WHERE id = ?`).get(String(sessionId || ""));
  if (!owned(row, userId)) {
    return { error: { status: 404, code: "NOT_FOUND", message: "没有这一局" } };
  }
  if (row.status !== "settled") {
    return { error: { status: 409, code: "NOT_SETTLED", message: "对局还没结算" } };
  }
  if (storedTrades(row).length < 1) {
    return { error: { status: 422, code: "NO_TRADES", message: "这局没有买卖，不能复盘" } };
  }

  // Legacy sessions lack a pinned chart: verify it before charging for a replay.
  const legacy = row.archive_bars ? null : archiveIntraday(userId, sessionId, db);
  if (legacy?.error) return legacy;
  try {
    const out = withImmediate(db, () => {
      const existing = db.prepare(`SELECT session_id FROM intraday_reviews WHERE session_id = ?`).get(row.id);
      const balance = getJiuCoinBalance(userId, db);
      if (existing) {
        return { unlocked: true, alreadyUnlocked: true, balance, price: INTRADAY_REVIEW_PRICE };
      }
      if (balance < INTRADAY_REVIEW_PRICE) {
        return {
          insufficient: true,
          balance,
        };
      }
      if (legacy) db.prepare("UPDATE intraday_sessions SET archive_bars=? WHERE id=? AND archive_bars IS NULL")
        .run(JSON.stringify(legacy.data.bars), row.id);
      const after = balance - INTRADAY_REVIEW_PRICE;
      db.prepare(
        `INSERT INTO intraday_reviews (session_id, user_id, price) VALUES (?, ?, ?)`
      ).run(row.id, userId, INTRADAY_REVIEW_PRICE);
      insertJiuCoinLedger(db, {
        userId,
        delta: -INTRADAY_REVIEW_PRICE,
        balanceAfter: after,
        reason: "intraday_review_purchase",
        refType: "intraday",
        refId: row.id,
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
      const again = db.prepare(`SELECT session_id FROM intraday_reviews WHERE session_id = ?`).get(row.id);
      if (again) {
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
