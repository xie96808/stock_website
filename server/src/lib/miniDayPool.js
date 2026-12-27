import { drawBatches, stocks, styleOf, MINI_DAY_REROLL_COST } from "../../../shared/miniGames.js";
import { getJiuCoinBalance, insertJiuCoinLedger } from "./jiuCoin.js";
import { invalidateCoinBoardCache } from "./coinBoard.js";

const reject = (message, status = 409) => ({ message, status });

function parseIds(json) {
  try {
    const ids = JSON.parse(json);
    return Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id) && stocks[id]) : [];
  } catch {
    return [];
  }
}

function validBatch(ids) {
  return (
    ids.length === 3 &&
    new Set(ids).size === 3 &&
    ids.every((id) => stocks[id]) &&
    ["稳健", "均衡", "高波动"].every((style, i) => styleOf(ids[i]) === style)
  );
}

export function publicPool(row) {
  if (!row) return null;
  const offered = parseIds(row.offered_json);
  const rerolls = Number(row.rerolls) || 0;
  return {
    stocks: offered,
    rerolls,
    nextCost: rerolls === 0 ? 0 : MINI_DAY_REROLL_COST,
  };
}

function dealFresh() {
  return drawBatches()[0];
}

function dealNext(seen, current) {
  const currentSet = new Set(current);
  return ["稳健", "均衡", "高波动"].map((style) => {
    const all = stocks.map((_, id) => id).filter((id) => styleOf(id) === style);
    const unused = all.filter((id) => !seen.has(id));
    const pool = unused.length ? unused : all.filter((id) => !currentSet.has(id));
    const pickFrom = pool.length ? pool : all;
    return pickFrom[Math.floor(Math.random() * pickFrom.length)];
  });
}

function readPool(db, user) {
  return db.prepare("SELECT * FROM mini_day_pool WHERE user_id=?").get(user);
}

export function ensurePool(db, user) {
  const existing = readPool(db, user);
  if (existing && validBatch(parseIds(existing.offered_json))) return existing;
  const batch = dealFresh();
  db.prepare(
    `INSERT INTO mini_day_pool(user_id, offered_json, seen_json, rerolls, updated_at)
     VALUES(?,?,?,0,datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       offered_json=excluded.offered_json,
       seen_json=excluded.seen_json,
       rerolls=0,
       updated_at=datetime('now')`,
  ).run(user, JSON.stringify(batch), JSON.stringify(batch));
  return readPool(db, user);
}

export function consumePool(db, user) {
  db.prepare("DELETE FROM mini_day_pool WHERE user_id=?").run(user);
}

export function offeredContains(db, user, stock) {
  const row = ensurePool(db, user);
  return parseIds(row.offered_json).includes(stock);
}

export function rerollPool(db, user, body = {}) {
  const row = ensurePool(db, user);
  const rerolls = Number(row.rerolls) || 0;
  if (Number.isInteger(body.rerolls) && body.rerolls !== rerolls) {
    return { pool: publicPool(row), charged: 0, stale: true };
  }
  const current = parseIds(row.offered_json);
  const seen = new Set(parseIds(row.seen_json));
  let next = dealNext(seen, current);
  for (let i = 0; i < 8 && next.join() === current.join(); i++) next = dealNext(seen, current);
  if (next.join() === current.join() || !validBatch(next)) return reject("这一批暂时换不开，请稍后再试", 503);
  const cost = rerolls === 0 ? 0 : MINI_DAY_REROLL_COST;
  if (cost) {
    if (getJiuCoinBalance(user, db) < cost) return reject("余额不足，本次没有扣费", 402);
    const balance = db
      .prepare(
        "UPDATE users SET jiu_coin_balance=jiu_coin_balance-? WHERE id=? AND jiu_coin_balance>=? RETURNING jiu_coin_balance AS balance",
      )
      .get(cost, user, cost);
    if (!balance) return reject("余额不足，本次没有扣费", 402);
    insertJiuCoinLedger(db, {
      userId: user,
      delta: -cost,
      balanceAfter: balance.balance,
      reason: "mini_day_reroll",
      refType: "mini_day_pool",
      refId: user + ":" + (rerolls + 1) + ":" + Date.now(),
      meta: { rerolls: rerolls + 1, stocks: next },
    });
    invalidateCoinBoardCache();
  }
  const seenNext = [...new Set([...seen, ...next])];
  db.prepare(
    "UPDATE mini_day_pool SET offered_json=?, seen_json=?, rerolls=?, updated_at=datetime('now') WHERE user_id=?",
  ).run(JSON.stringify(next), JSON.stringify(seenNext), rerolls + 1, user);
  return { pool: publicPool(readPool(db, user)), charged: cost };
}
