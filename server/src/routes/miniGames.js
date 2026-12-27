import { Router } from "express";
import { randomUUID } from "node:crypto";
import { requireUser } from "../middleware/request.js";
import { openDb } from "../db/connection.js";
import { ok, fail } from "../lib/http.js";
import { deal } from "../lib/miniKing.js";
import { beginDay, act, reactDay, ending, publicDay } from "../lib/miniDay.js";
import { consumePool, ensurePool, offeredContains, publicPool, rerollPool } from "../lib/miniDayPool.js";
import { getJiuCoinBalance, insertJiuCoinLedger } from "../lib/jiuCoin.js";
import { invalidateCoinBoardCache } from "../lib/coinBoard.js";
import { MINI_COST, stocks, times } from "../../../shared/miniGames.js";

const router = Router();
function summary(db, user) {
  const records = db
    .prepare("SELECT MAX(score) best FROM mini_games WHERE user_id=? AND kind='king'")
    .get(user);
  const book = db
    .prepare("SELECT DISTINCT ending FROM mini_games WHERE user_id=? AND ending IS NOT NULL")
    .pluck()
    .all(user);
  return { balance: getJiuCoinBalance(user, db), best: records.best || 0, book };
}
function publicGame(row) {
  if (!row) return null;
  const state = JSON.parse(row.state_json);
  const result = { id: row.id, kind: row.kind, phase: row.phase, revision: row.revision };
  if (row.kind === "day") return { ...result, day: publicDay(state.day), ending: row.ending };
  const { round, timed, score, deck, history, deadline } = state;
  const q = deck?.[round];
  const extra =
    row.phase === "pick"
      ? {
          bars: q.p.map((item) => item.b.slice(0, 20)),
          left: timed ? Math.max(0, deadline - Date.now()) : null,
        }
      : row.phase === "reveal"
        ? { question: q, answer: history.at(-1) }
        : { history };
  return { ...result, round, timed, score, ...extra };
}
function current(db, user, kind) {
  return db.prepare("SELECT * FROM mini_games WHERE user_id=? AND kind=? AND phase!='done'").get(user, kind);
}
const reject = (message, status = 409) => ({ message, status });
function start(db, user, kind, body) {
  const existing = db
    .prepare("SELECT * FROM mini_games WHERE user_id=? AND request_key=?")
    .get(user, body.key);
  if (existing) return existing.kind === kind ? { row: existing } : reject("请求已失效");
  const active = current(db, user, kind);
  if (active) return { row: active };
  const price = MINI_COST[kind];
  if (body.price !== price) return reject("入场价已更新，请刷新后确认");
  if (kind === "day") {
    if (!Number.isInteger(body.stock) || !stocks[body.stock]) return reject("请选择标的", 400);
    if (!offeredContains(db, user, body.stock)) return reject("请从当前三只里选择", 400);
  }
  if (getJiuCoinBalance(user, db) < price) return reject("余额不足，本次没有扣费", 402);
  let deck;
  if (kind === "king") {
    const previous = db
      .prepare(
        "SELECT state_json FROM mini_games WHERE user_id=? AND kind='king' AND phase='done' ORDER BY rowid DESC LIMIT 1",
      )
      .get(user);
    try {
      deck = deal(previous ? JSON.parse(previous.state_json).history.flatMap((h) => h.codes) : []);
    } catch {
      return reject("行情暂不可用，本次没有扣费", 503);
    }
  }
  if (kind === "king" && !deck) return reject("行情暂时不足，本次没有扣费", 503);
  const id = randomUUID();
  const state =
    kind === "king"
      ? {
          deck,
          round: 0,
          history: [],
          score: 0,
          streak: 0,
          timed: body.timed !== false,
          deadline: Date.now() + 15000,
        }
      : { day: beginDay(body.stock) };
  const balance = db
    .prepare(
      "UPDATE users SET jiu_coin_balance=jiu_coin_balance-? WHERE id=? AND jiu_coin_balance>=? RETURNING jiu_coin_balance AS balance",
    )
    .get(price, user, price);
  if (!balance) return reject("余额不足，本次没有扣费", 402);
  db.prepare(
    "INSERT INTO mini_games(id,user_id,request_key,kind,price,phase,state_json) VALUES(?,?,?,?,?,?,?)",
  ).run(id, user, body.key, kind, price, kind === "day" ? "story" : "pick", JSON.stringify(state));
  insertJiuCoinLedger(db, {
    userId: user,
    delta: -price,
    balanceAfter: balance.balance,
    reason: "mini_game_entry",
    refType: "mini_game",
    refId: id,
    meta: { kind },
  });
  if (kind === "day") consumePool(db, user);
  return { row: current(db, user, kind), charged: price };
}
function advance(db, user, id, body) {
  const row = db.prepare("SELECT * FROM mini_games WHERE id=? AND user_id=?").get(id, user);
  if (!row) return reject("没有这局游戏", 404);
  // Retrying a lost response or submitting from a second tab just returns current state.
  if (row.phase === "done" || row.revision !== body.revision) return { row };
  const state = JSON.parse(row.state_json);
  let phase = row.phase,
    score = null,
    end = null;
  const i = body.choice;
  if (phase === "story" && typeof body.reaction === "string") {
    if (!reactDay(state.day, body.reaction)) return { row };
  } else if (phase === "reveal") {
    if (body.action !== "next") return reject("请先查看本关结果");
    if (state.round === 4) {
      phase = "done";
      score = state.score;
      delete state.deck;
    } else {
      phase = "pick";
      state.round++;
      state.deadline = Date.now() + 15000;
    }
  } else if (!Number.isInteger(i) || i > 2 || i < (phase === "story" ? 0 : -1))
    return reject("选项无效", 400);
  else if (phase === "story") {
    act(state.day, i);
    if (state.day.i === times.length) {
      end = ending(state.day);
      phase = "done";
    }
  } else {
    const pick = state.timed && Date.now() >= state.deadline ? -1 : i;
    const q = state.deck[state.round];
    const win = q.p.findIndex((a) => a.r === Math.max(...q.p.map((b) => b.r)));
    state.streak = pick === win ? state.streak + 1 : 0;
    const gain = state.streak ? 100 + 20 * (state.streak - 1) : 0;
    state.score += gain;
    state.history.push({
      pick,
      win,
      gain,
      codes: q.p.map((a) => a.code),
      names: q.p.map((a) => a.n),
      change: q.p[win].r,
    });
    phase = "reveal";
  }
  db.prepare(
    "UPDATE mini_games SET revision=revision+1,phase=?,state_json=?,score=?,ending=? WHERE id=?",
  ).run(phase, JSON.stringify(state), score, end, id);
  return { row: db.prepare("SELECT * FROM mini_games WHERE id=?").get(id) };
}

function send(res, db, user, result, kind) {
  if (result.message) return fail(res, result.status, "MINI_GAME_ERROR", result.message);
  if (result.charged) invalidateCoinBoardCache();
  const game = publicGame(result.row);
  const payload = { ...summary(db, user), game, charged: result.charged || 0 };
  if (result.pool) payload.pool = result.pool;
  else if (kind === "day" && !game) payload.pool = publicPool(ensurePool(db, user));
  return ok(res, payload);
}
router.use("/mini-games", requireUser, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.get("/mini-games/:kind", (req, res) => {
  const db = openDb(),
    user = req.user.id,
    kind = req.params.kind;
  if (!Object.hasOwn(MINI_COST, kind)) return fail(res, 400, "BAD_GAME", "未知玩法");
  return send(
    res,
    db,
    user,
    db.transaction(() => ({ row: current(db, user, kind) })).immediate(),
    kind,
  );
});
router.post("/mini-games/day/reroll", (req, res) => {
  const db = openDb(),
    user = req.user.id;
  if (current(db, user, "day")) return fail(res, 409, "MINI_GAME_ERROR", "本局还没结束，不能换一批");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  return send(res, db, user, db.transaction(() => rerollPool(db, user, body)).immediate(), "day");
});
router.post("/mini-games/:kind/start", (req, res) => {
  const db = openDb(),
    user = req.user.id,
    kind = req.params.kind;
  if (
    !Object.hasOwn(MINI_COST, kind) ||
    typeof req.body?.key !== "string" ||
    !/^[-a-zA-Z0-9_]{16,80}$/.test(req.body.key)
  )
    return fail(res, 400, "BAD_GAME", "开局参数错误");
  return send(res, db, user, db.transaction(() => start(db, user, kind, req.body)).immediate(), kind);
});
router.post("/mini-games/:id/step", (req, res) => {
  const db = openDb(),
    user = req.user.id;
  if (!Number.isInteger(req.body?.revision)) return fail(res, 400, "BAD_STEP", "进度无效");
  return send(res, db, user, db.transaction(() => advance(db, user, req.params.id, req.body)).immediate());
});
export default router;
