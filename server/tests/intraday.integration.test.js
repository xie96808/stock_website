import test from "node:test";
import assert from "node:assert/strict";
import { prepareTestEnv, startTestServer } from "./helpers.js";

prepareTestEnv();

const { openDb } = await import("../src/db/connection.js");
const { getJiuCoinBalance, JIU_COIN_REGISTER_GRANT } = await import("../src/lib/jiuCoin.js");
const { config } = await import("../src/lib/config.js");

const ctx = await startTestServer();
const { api, register, stop, jar } = ctx;

test.after(async () => {
  await stop();
});

function clearJar() {
  for (const k of Object.keys(jar)) delete jar[k];
}

function charge(auth, key) {
  return api("/api/v1/intraday/sessions", {
    method: "POST",
    csrf: auth.csrfToken,
    headers: { "Idempotency-Key": key },
    body: {},
  });
}

test("config exposes intradayMode", async () => {
  const cfg = await api("/api/v1/config");
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.data.features.intradayMode, true);
});

test("a registered user pays 20 and does not open a cloud game session", async () => {
  const auth = await register(`idt${Date.now().toString(36)}`);
  const before = getJiuCoinBalance(auth.user.id);
  assert.equal(before, JIU_COIN_REGISTER_GRANT);
  const key = `intraday-key-${Date.now()}`;
  const created = await charge(auth, key);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.data.cost, 20);
  assert.equal(created.json.data.balance, before - 20);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);
  const sessions = openDb().prepare(`SELECT COUNT(*) AS n FROM game_sessions WHERE user_id = ?`).get(auth.user.id);
  assert.equal(sessions.n, 0);

  const again = await charge(auth, key);
  assert.equal(again.status, 200);
  assert.equal(again.json.data.replay, true);
  assert.equal(getJiuCoinBalance(auth.user.id), before - 20);

  const classic = await api("/api/v1/games", {
    method: "POST",
    csrf: auth.csrfToken,
    headers: { "Idempotency-Key": `classic-${Date.now()}` },
    body: { fillMode: "next_open", pick: { stockIndex: 0, windowStartIndex: 30, historyLength: 30 } },
  });
  assert.equal(classic.status, 201, JSON.stringify(classic.json));
});

test("insufficient funds, guests, and anonymous follow the existing coin rules", async () => {
  const auth = await register(`poor${Date.now().toString(36)}`);
  openDb().prepare(`UPDATE users SET jiu_coin_balance = 10 WHERE id = ?`).run(auth.user.id);
  const poor = await charge(auth, `poor-${Date.now()}`);
  assert.equal(poor.status, 402);
  assert.equal(poor.json.error.code, "INSUFFICIENT_FUNDS");
  assert.equal(getJiuCoinBalance(auth.user.id), 10);

  clearJar();
  const guest = await api("/api/v1/auth/guest", { method: "POST" });
  assert.equal(guest.status, 201, JSON.stringify(guest.json));
  const blocked = await api("/api/v1/intraday/sessions", {
    method: "POST",
    csrf: guest.json.data.csrfToken,
    headers: { "Idempotency-Key": `guest-${Date.now()}` },
    body: {},
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, "GUEST_RESTRICTED");

  clearJar();
  const anon = await api("/api/v1/intraday/sessions", {
    method: "POST",
    headers: { "Idempotency-Key": `anon-${Date.now()}` },
    body: {},
  });
  assert.equal(anon.status, 401);
});

test("the flag hides the mode without touching classic create", async () => {
  config.intradayModeEnabled = false;
  try {
    const auth = await register(`off${Date.now().toString(36)}`);
    const off = await charge(auth, `off-${Date.now()}`);
    assert.equal(off.status, 403);
    assert.equal(off.json.error.code, "FEATURE_DISABLED");
    const cfg = await api("/api/v1/config");
    assert.equal(cfg.json.data.features.intradayMode, false);
  } finally {
    config.intradayModeEnabled = true;
  }
});
