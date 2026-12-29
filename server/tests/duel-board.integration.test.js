import test from "node:test";
import assert from "node:assert/strict";
import { prepareTestEnv, startTestServer } from "./helpers.js";
prepareTestEnv();
const { config } = await import("../src/lib/config.js");
const { openDb } = await import("../src/db/connection.js");
const ctx = await startTestServer();
test.after(() => ctx.stop());
const db = openDb(),
  get = () => ctx.api("/api/v1/pvp/leaderboard");
test("PvP ranking: opt-in only, rank ties, placement, personal row, no private identifiers", async () => {
  config.pvpBattleEnabled = false;
  assert.equal((await get()).status, 403);
  config.pvpBattleEnabled = true;
  const auth = await ctx.register("board_duel");
  const user = db.prepare(
    "INSERT INTO users(username_normalized,password_hash,nickname,avatar_id,leaderboard_opt_in) VALUES(?, '!', ?, 1, 1)",
  );
  const rate = db.prepare(
    "INSERT INTO pvp_ratings(user_id,rating,games,wins,losses,draws,updated_at) VALUES(?,?,10,?,10-?,0,0)",
  );
  rate.run(auth.user.id, 920, 3, 3);
  for (const [i, flag] of [
    "is_bot=1",
    "role='admin'",
    "status='deleted'",
    "status='disabled'",
    "is_guest=1",
    "leaderboard_opt_in=0",
  ].entries()) {
    const uid = user.run("notranked" + i, "隐藏" + i).lastInsertRowid;
    db.prepare("UPDATE users SET " + flag + " WHERE id=?").run(uid);
    rate.run(uid, 2100, 8, 8);
  }
  const empty = (await get()).json.data;
  assert.deepEqual(empty.top10, []);
  assert.equal(empty.myRank, null);
  db.prepare("UPDATE users SET leaderboard_opt_in=1 WHERE id=?").run(auth.user.id);
  for (let i = 0; i < 10; i++) {
    const uid = user.run("ranked" + i, "玩家" + i).lastInsertRowid;
    rate.run(uid, 1200, i, i);
  }
  const result = (await get()).json.data;
  assert.equal(result.top10.length, 10);
  assert.equal(result.top10[0].nickname, "玩家9");
  assert.equal(result.top10[0].winRate, 90);
  assert.equal(result.myRank, 11);
  assert.equal(result.myEntry.points, 20);
  assert.doesNotMatch(JSON.stringify(result), /hidden|隐藏|user_id|userId|username|board_duel|password|rating/);
  db.prepare("UPDATE pvp_ratings SET games=1,wins=1,losses=0,rating=1300 WHERE user_id=?").run(auth.user.id);
  const first = (await get()).json.data;
  assert.equal(first.myRank, 1);
  assert.equal(first.top10[0].placement, true);
  assert.equal(first.myEntry, null);
});
