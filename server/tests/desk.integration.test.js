import test from "node:test";
import assert from "node:assert/strict";
import { prepareTestEnv, startTestServer } from "./helpers.js";
prepareTestEnv();
const { openDb } = await import("../src/db/connection.js");
const { coinFlow } = await import("../src/lib/adminCoinFlow.js");
const ctx = await startTestServer();
const { register, api } = ctx;
test.after(() => ctx.stop());
const db = openDb();
const path = "/api/v1/me/desk";
const read = async () => (await api(path)).json.data;
const post = (u, body) => api(path, { method: "POST", csrf: u.csrfToken, body });
test("login required and initial wardrobe is free", async () => {
  assert.equal((await api(path)).status, 401);
  const guest = await api("/api/v1/auth/guest", { method: "POST" });
  assert.equal(guest.status, 201);
  assert.equal((await api(path)).status, 403);
  assert.equal((await post(guest.json.data, {})).status, 403);
  await register("desk_init");
  const s = await read();
  assert.equal(s.catalog.length, 5);
  assert.equal(s.revision, 0);
  assert.deepEqual(s.owned, []);
});
test("price, slot, funds, CSRF and rollback guards", async () => {
  const u = await register("desk_guard"),
    s = await read();
  const body = { revision: 0, choices: ["sun", "crown", "dark", "tea", "plain"], cost: 600 };
  assert.equal((await post(u, body)).status, 402);
  assert.equal((await post(u, { ...body, cost: 0 })).status, 409);
  assert.equal((await post(u, { ...body, choices: Array(5).fill("sun") })).status, 400);
  assert.equal((await api(path, { method: "POST", csrf: "bad", body })).status, 403);
  db.exec(
    "CREATE TEMP TRIGGER fail_desk BEFORE INSERT ON jiu_coin_ledger WHEN new.reason='desk_purchase' AND new.ref_id='tea' BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  try {
    assert.equal(
      (await post(u, { ...body, choices: ["sun", "crown", "round", "tea", "plain"], cost: 400 })).status,
      500,
    );
  } finally {
    db.exec("DROP TRIGGER fail_desk");
  }
  assert.deepEqual(await read(), s);
});
test("two submitted orders charge once; re-equipping is free; stale writes cannot replace another outfit", async () => {
  const u = await register("desk_live"),
    s = await read();
  const body = { revision: 0, choices: ["night", "bud", "round", "tea", "plain"], cost: 200 };
  const rs = await Promise.all([post(u, body), post(u, body)]);
  assert.deepEqual(rs.map((r) => r.json.data.charged).sort(), [0, 200]);
  const after = await read();
  assert.deepEqual(after.choices, body.choices);
  assert.equal(after.balance, s.balance - 200);
  assert.equal((await post(u, { ...body, choices: s.choices, cost: 0 })).status, 409);
  await post(u, { revision: 1, choices: s.choices, cost: 0 });
  assert.equal((await post(u, { ...body, revision: 2, cost: 0 })).json.data.state.balance, after.balance);
  assert.deepEqual(
    db
      .prepare(
        "SELECT delta,balance_after FROM jiu_coin_ledger WHERE user_id=? AND reason='desk_purchase' ORDER BY id",
      )
      .raw()
      .all(u.user.id),
    [
      [-80, s.balance - 80],
      [-120, s.balance - 200],
    ],
  );
  assert.equal(coinFlow(db, "2020-01-01", Date.now()).rows.find((x) => x.reason === "desk_purchase").amount, 200);
  await register("desk_other");
  assert.deepEqual((await read()).owned, []);
});

test("free skies remain free; paid skies cannot be equipped without payment and stay owned", async () => {
  const u = await register("sky_desk"),
    s = await read();
  assert.deepEqual(
    s.catalog[0].items.map((x) => x.price),
    [0, 0, 0, 0, 180, 320],
  );
  const sky = (id, cost, revision) => post(u, { choices: [id, ...s.choices.slice(1)], cost, revision });
  assert.equal((await sky("aurora", 0, 0)).status, 409);
  assert.equal((await sky("sakura", 180, 0)).json.data.charged, 180);
  assert.equal((await sky("rain", 0, 1)).json.data.charged, 0);
  assert.equal((await sky("sakura", 0, 2)).json.data.charged, 0);
  assert.equal((await read()).balance, s.balance - 180);
});
