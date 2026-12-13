import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dailyHomeEntryHidden } from "../js/daily-challenge-pure.js";

const homeArcade = readFileSync(new URL("../js/home-arcade.js", import.meta.url), "utf8");

test("homepage pill stays for a fresh or in-progress daily challenge", () => {
  assert.equal(dailyHomeEntryHidden(null), false);
  assert.equal(dailyHomeEntryHidden({ ready: false }), false);
  assert.equal(dailyHomeEntryHidden({ ready: true, remainingChance: 1, attempt: null, activeGame: null }), false);
  assert.equal(dailyHomeEntryHidden({ ready: true, remainingChance: null }), false);
  assert.equal(dailyHomeEntryHidden({
    ready: true,
    remainingChance: 0,
    activeGame: { gameId: "g1", status: "active" },
    attempt: { status: "active" },
  }), false);
});

test("homepage pill hides once today's chance is used and nothing is in progress", () => {
  for (const status of ["settled", "settle_late", "abandoned", "expired"]) {
    assert.equal(dailyHomeEntryHidden({
      ready: true,
      remainingChance: 0,
      activeGame: null,
      attempt: { status },
    }), true, status);
  }
  assert.equal(dailyHomeEntryHidden({ ready: true, remainingChance: 0, activeGame: null, attempt: null }), true);
});

test("a visible homepage re-reads today's status without polling", () => {
  assert.match(homeArcade, /document\.addEventListener\("visibilitychange"/);
  assert.match(homeArcade, /window\.addEventListener\("pageshow"/);
  assert.match(homeArcade, /function homepageShowing\(\)/);
  assert.match(homeArcade, /visibilityState === "hidden"/);
  assert.match(homeArcade, /start\.style\.display === "none"/);
  assert.equal(homeArcade.includes("setInterval(refreshDailyPill"), false);
  assert.equal(homeArcade.includes("setInterval(() =>"), false);
});
