import test from "node:test";
import assert from "node:assert/strict";
import { prepareTestEnv, startTestServer } from "./helpers.js";
import { buildBank } from "../src/lib/miniKing.js";
import { beginDay, pathCount, act, reactDay, ending, publicDay, dayEpilogue, dayTape } from "../src/lib/miniDay.js";
import { stocks, endings, profiles, drawBatches, styleOf } from "../../shared/miniGames.js";

prepareTestEnv();

const { openDb } = await import("../src/db/connection.js");
const ctx = await startTestServer();
const { register, api } = ctx;
const db = openDb();
test.after(() => ctx.stop());
const post = (auth, path, body) =>
  api("/api/v1/mini-games/" + path, { method: "POST", csrf: auth.csrfToken, body });
const wallet = (id) => db.prepare("SELECT jiu_coin_balance FROM users WHERE id=?").pluck().get(id);

test("king: atomic entry, hidden future, resume, timeout and five rounds", async () => {
  const auth = await register("king_test");
  const id = auth.user.id,
    before = wallet(id);
  const body = { key: "king-game-test-010", price: 15, timed: true };
  const bad = await post(auth, "king/start", { ...body, price: 1 });
  assert.equal(bad.status, 409);
  assert.equal(wallet(id), before);
  const results = await Promise.all([
    post(auth, "king/start", body),
    post(auth, "king/start", { ...body, key: body.key + "2" }),
  ]);
  for (const res of results) assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 220));
  let g = results[0].json.data.game;
  assert.equal(g.id, results[1].json.data.game.id);
  assert.equal(wallet(id), before - 15);
  const url = g.id + "/step";
  const state = await api("/api/v1/mini-games/king");
  assert.equal(state.json.data.game.id, g.id);
  for (let round = 0; round < 5; round++) {
    assert.equal(g.phase, "pick");
    assert.equal(g.round, round);
    assert.equal(g.bars.length, 3);
    assert.ok(g.bars.every((b) => b.length === 20));
    assert.equal(g.question, undefined);
    assert.equal(g.history, undefined);
    if (!round)
      db.prepare("UPDATE mini_games SET state_json=json_set(state_json,'$.deadline',0) WHERE id=?").run(g.id);
    const pick = { choice: 1, revision: g.revision };
    g = (await post(auth, url, pick)).json.data.game;
    assert.equal(g.phase, "reveal");
    assert.equal(g.question.p[0].b.length, 25);
    if (!round) assert.equal(g.answer.pick, -1);
    assert.equal((await post(auth, url, pick)).json.data.game.revision, g.revision);
    g = (await post(auth, url, { revision: g.revision, action: "next" })).json.data.game;
  }
  assert.equal(g.history.length, 5);
  assert.equal(g.phase, "done");
  const paid = results.find((r) => r.json.data.charged === 15);
  assert.ok(paid);
  assert.equal(
    (await post(auth, "king/start", paid === results[0] ? body : { ...body, key: body.key + "2" })).json.data
      .charged,
    0,
  );
  assert.equal(wallet(id), before - 15);
  const other = await register("king_other");
  assert.equal((await post(other, url, { revision: 0, choice: 1 })).status, 404);
});

async function dayPool(auth) {
  const r = await api("/api/v1/mini-games/day");
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 220));
  assert.equal(r.json.data.pool.stocks.length, 3);
  return r.json.data.pool;
}

test("story purchase, persistent ending, insufficient balance and ledger rollback", async () => {
  const auth = await register("day_test"),
    id = auth.user.id;
  const pool = await dayPool(auth);
  const body = { key: "story-game-test-01", price: 30, stock: pool.stocks[0] };
  const set = db.prepare("UPDATE users SET jiu_coin_balance=? WHERE id=?");
  set.run(29, id);
  assert.equal((await post(auth, "day/start", body)).status, 402);
  set.run(30, id);
  db.exec(
    "CREATE TEMP TRIGGER ledger_fail BEFORE INSERT ON jiu_coin_ledger WHEN NEW.reason='mini_game_entry' BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  try {
    assert.equal((await post(auth, "day/start", body)).status, 500);
  } finally {
    db.exec("DROP TRIGGER ledger_fail");
  }
  assert.equal(wallet(id), 30);
  const r = await post(auth, "day/start", body);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.game.day.stock, pool.stocks[0]);
  assert.equal(r.json.data.game.day.path, undefined);
  assert.equal(r.json.data.game.day.tape.prevClose, 1000);
  assert.ok(r.json.data.game.day.tape.points.length >= 1);
  assert.equal(r.json.data.game.day.tape.marks.length, 0);
  assert.equal((await post(auth, "day/start", { ...body, key: "story-game-test-02" })).json.data.charged, 0);
  let g = r.json.data.game;
  assert.equal(wallet(id), 0);
  for (let n = 0; n < 10; n++)
    g = (await post(auth, g.id + "/step", { revision: g.revision, choice: n % 3 })).json.data.game;
  assert.equal(g.phase, "done");
  assert.equal(g.day.notes.length, 10);
  assert.equal(g.day.epilogue.beats.length, 3);
  assert.ok(g.day.epilogue.monologue);
  assert.ok(g.day.tape.points.length > 10);
  assert.equal(g.day.tape.closeFen, Math.round(Number(g.day.price) * 100));
  const info = (await api("/api/v1/mini-games/day")).json.data;
  assert.deepEqual(info.book, [g.ending]);
  assert.equal(info.balance, 0);
  assert.equal(info.game, null);
  assert.equal(
    db
      .prepare("SELECT count(*) FROM jiu_coin_ledger WHERE user_id=? AND reason='mini_game_entry'")
      .pluck()
      .get(id),
    1,
  );
});

test("day: first reroll is free and returns a new non-duplicate batch", async () => {
  const auth = await register("day_reroll_free");
  const before = wallet(auth.user.id);
  const first = await dayPool(auth);
  assert.equal(first.rerolls, 0);
  assert.equal(first.nextCost, 0);
  const again = await dayPool(auth);
  assert.deepEqual(again.stocks, first.stocks);
  const rolled = await post(auth, "day/reroll", { rerolls: 0 });
  assert.equal(rolled.status, 200, JSON.stringify(rolled.json).slice(0, 220));
  assert.equal(rolled.json.data.charged, 0);
  assert.equal(wallet(auth.user.id), before);
  const next = rolled.json.data.pool;
  assert.equal(next.rerolls, 1);
  assert.equal(next.nextCost, 20);
  assert.equal(next.stocks.length, 3);
  assert.notDeepEqual(next.stocks, first.stocks);
  assert.equal(new Set([...first.stocks, ...next.stocks]).size, 6);
  assert.deepEqual((await dayPool(auth)).stocks, next.stocks);
});

test("day: later rerolls deduct 20 coins and fail cleanly when balance is short", async () => {
  const auth = await register("day_reroll_paid");
  const id = auth.user.id;
  await dayPool(auth);
  const free = await post(auth, "day/reroll", { rerolls: 0 });
  assert.equal(free.status, 200);
  assert.equal(free.json.data.charged, 0);
  const before = wallet(id);
  const paid = await post(auth, "day/reroll", { rerolls: 1 });
  assert.equal(paid.status, 200, JSON.stringify(paid.json).slice(0, 220));
  assert.equal(paid.json.data.charged, 20);
  assert.equal(wallet(id), before - 20);
  assert.equal(paid.json.data.pool.rerolls, 2);
  assert.equal(
    db.prepare("SELECT count(*) FROM jiu_coin_ledger WHERE user_id=? AND reason='mini_day_reroll'").pluck().get(id),
    1,
  );
  db.prepare("UPDATE users SET jiu_coin_balance=? WHERE id=?").run(19, id);
  const poor = await post(auth, "day/reroll", { rerolls: 2 });
  assert.equal(poor.status, 402);
  assert.match(String(poor.json.error.message), /余额不足/);
  assert.equal(wallet(id), 19);
  assert.equal((await dayPool(auth)).rerolls, 2);
});

test("day: start rejects stock indices outside the currently offered batch", async () => {
  const auth = await register("day_offer_guard");
  const pool = await dayPool(auth);
  const outsider = stocks.findIndex((_, id) => !pool.stocks.includes(id));
  assert.ok(outsider >= 0);
  const blocked = await post(auth, "day/start", {
    key: "story-offer-guard-01",
    price: 30,
    stock: outsider,
  });
  assert.equal(blocked.status, 400);
  assert.match(String(blocked.json.error.message), /当前三只/);
  const started = await post(auth, "day/start", {
    key: "story-offer-guard-02",
    price: 30,
    stock: pool.stocks[1],
  });
  assert.equal(started.status, 200, JSON.stringify(started.json).slice(0, 220));
  assert.equal(started.json.data.game.day.stock, pool.stocks[1]);
});

test("optional reactions: once, no trade, no charge, no reset on resume or expiry", async () => {
  const auth = await register("day_event_test");
  const stock = (await dayPool(auth)).stocks[0];
  let g = (await post(auth,"day/start",{key:"day-event-test-001",price:30,stock})).json.data.game;
  const balance = wallet(auth.user.id);
  const send = async (body) => (await post(auth,g.id+"/step",{revision:g.revision,...body})).json.data.game;
  for(const choice of [0,2]) g=await send({choice});
  const before=g;
  assert.equal(g.day.event.kind,"boss");
  assert.equal((await send({reaction:"answer"})).revision,g.revision);
  g=await send({reaction:"hideScreen"});
  assert.equal(g.day.job,before.day.job+8);
  assert.equal(g.day.i,2);
  assert.deepEqual(g.day.tape,before.day.tape);
  assert.equal((await send({reaction:"hideScreen",revision:before.revision})).revision,g.revision);
  assert.equal((await send({reaction:"hideScreen"})).revision,g.revision);
  assert.equal((await api("/api/v1/mini-games/day")).json.data.game.day.impact,g.day.impact);
  for(const choice of [1,1]) g=await send({choice});
  assert.equal(g.day.event.kind,"phone");
  db.prepare("UPDATE mini_games SET state_json=json_set(state_json,'$.day.event.until',0) WHERE id=?").run(g.id);
  const late=await send({reaction:"answer"});
  assert.equal(late.revision,g.revision);
  assert.equal(late.day.event,null);
  assert.equal(late.day.mood,g.day.mood);
  assert.equal((await send({choice:0})).day.i,5);
  assert.equal(wallet(auth.user.id),balance);
});

test("all ten decision stages have three valid choices, every path ends", () => {
  const all = new Set();
  function walk(d) {
    if (d.i === 10) {
      const id = ending(d);
      if (!endings[id] || d.notes.length !== 10) throw Error("missing ending");
      all.add(id);
      return;
    }
    for (let n = 0; n < 3; n++) {
      const next = { ...d, notes: d.notes.slice() };
      act(next, n);
      if (
        next.cash < 0 ||
        next.old < 0 ||
        next.old > d.old ||
        next.fresh < d.fresh ||
        !next.notes.at(-1).result
      )
        throw Error("invalid branch");
      walk(next);
    }
  }
  for (let s = 0; s < stocks.length; s++) for (let path = 0; path < pathCount; path++) walk(beginDay(s, path));
  for (let s = 0; s < stocks.length; s++) {
    const d = beginDay(s);
    for (let i = 0; i < 10; i++) {
      assert.equal(publicDay(d).options.length, 3);
      act(d, i % 3);
    }
    assert.equal(publicDay(d).options.length, 0);
  }
  assert.equal(all.size, endings.length);
});
test("96 distinct December windows, no reused stocks or ambiguous winner", () => {
  const bank = buildBank();
  assert.equal(bank.length, 96);
  assert.equal(new Set(bank.flatMap((q) => q.p.map((a) => a.code))).size, 288);
  for (const q of bank) {
    assert.match(q.date, /^2026-12-/);
    assert.match(q.end, /^2026-12-/);
    assert.equal(q.p.length, 3);
    for (const a of q.p) {
      assert.equal(a.b.length, 25);
      assert.equal(a.r, 100 * (a.b[24][1] / a.b[19][1] - 1));
    }
    assert.equal(new Set(q.p.map((a) => a.r.toFixed(2))).size, 3);
  }
});

test("day: six mixed batches without repeats and optional investigation for each stock", () => {
  const batches = drawBatches();
  assert.equal(batches.length, 6);
  assert.equal(new Set(batches.flat()).size, 18);
  assert.equal(profiles.length, stocks.length);
  for (const batch of batches) {
    assert.deepEqual(batch.map(styleOf), ["稳健", "均衡", "高波动"]);
    for (const id of batch) {
      const d = beginDay(id);
      for (const n of [2,1,1,2,2,2,2,0,2,0]) act(d,n);
      assert.equal(d.notes[3].label, profiles[id][1]);
      assert.match(publicDay(d).investigation, /核实完成/);
    }
  }
  const legacy = beginDay(1,0);
  delete legacy.edition;
  for (const n of [2,1,1,2,2,2,2,0]) act(legacy,n);
  assert.equal(legacy.notes[7].label, "主动讲项目进度");
  const closed = beginDay(1, 0);
  for (let n = 0; n < 10; n++) act(closed, n % 3);
  const epi = dayEpilogue(closed);
  assert.equal(epi.beats.length, 3);
  assert.deepEqual(epi.beats.map((b) => b.time), ["15:05", "18:35", "21:30"]);
  assert.ok(epi.monologue.length > 8);
  const oldDone = beginDay(0, 0);
  delete oldDone.edition;
  oldDone.i = 10;
  oldDone.notes = Array.from({ length: 10 }, () => ({ label: "旧档", result: "旧档", price: 1000, shares: 0 }));
  assert.equal(publicDay(oldDone).epilogue.beats.length, 3);
});

test("day tape is deterministic, hits every act anchor, and rebuilds old saves", () => {
  const d = beginDay(3, 2);
  act(d, 0);
  act(d, 2);
  const first = publicDay(d);
  const again = publicDay(d);
  assert.deepEqual(first.tape, again.tape);
  assert.equal(first.path, undefined);
  assert.equal(first.tape.prevClose, 1000);
  const anchors = first.tape.points.filter((p) => p.act != null);
  assert.equal(anchors.length, d.i + 1);
  for (const point of anchors) {
    const view = { ...d, i: point.act };
    assert.equal(point.fen, Math.round(Number(publicDay(view).price) * 100));
  }
  assert.equal(first.tape.marks.length, d.notes.filter((n) => n.shares).length);
  assert.ok(first.tape.marks.every((m) => m.side === "buy" || m.side === "sell"));
  const legacy = beginDay(1, 0);
  delete legacy.edition;
  act(legacy, 0);
  const rebuilt = dayTape(legacy);
  assert.ok(rebuilt.points.length > 2);
  assert.equal(rebuilt.marks[0].side, "buy");
  const bare = { stock: 1, i: 0, notes: [] };
  assert.ok(dayTape(bare).points.length >= 1);
});


test("morning decisions unlock different illustrated lunch and closing events", () => {
  for (const [i, badge] of ["直播翻车", "改稿之王", "咖啡救场"].entries()) {
    const d = beginDay(3, 0);
    for (const n of [0, i, 1, 1, 0, 0, 1, 1, 2, 0]) {
      const expected = [5, 8, 9].includes(d.i) ? ["phone", "book", "coffee"][i] : null;
      assert.equal(publicDay(d).sticker, expected);
      act(d, n);
    }
    assert.equal(publicDay(d).notes.at(-1).badge, badge);
    assert.ok(endings[ending(d)]);
  }
  const old = beginDay(0, 0);
  delete old.sideStories;
  for (const n of [0, 2, 1, 1, 0]) act(old, n);
  assert.equal(publicDay(old).options[0], "和老王分一份饭");
});

test("phone reactions are exclusive and respect server deadlines", () => {
  for (const [action, mood, job] of [["answer", 8, 0], ["mute", 0, 6]]) {
    const d = beginDay(0, 0);
    for (const n of [0, 1, 0, 1]) act(d, n);
    const { mood: beforeMood, job: beforeJob, event } = d;
    assert.equal(reactDay(d, action, event.until), false);
    assert.equal(reactDay(d, action, event.until - 1), true);
    assert.equal(reactDay(d, "mute", event.until - 1), false);
    assert.equal(d.mood, beforeMood + mood);
    assert.equal(d.job, beforeJob + job);
  }
});
