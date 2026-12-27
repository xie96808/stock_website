import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { periodOf, times } from "../shared/miniGames.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = readFileSync(join(ROOT, "js/mini-games.js"), "utf8");
const css = readFileSync(join(ROOT, "css/home-arcade.css"), "utf8");

test("day selection keeps mixed batches and drops the full 18-stock browse", () => {
  assert.doesNotMatch(js, /全部 /);
  assert.doesNotMatch(js, /browseStocks/);
  assert.doesNotMatch(js, /drawBatches/);
  assert.doesNotMatch(js, /三选一/);
  assert.doesNotMatch(js, /仅扣入场费/);
  assert.match(js, /mg-reroll is-free/);
  assert.match(js, /coinIconHtml\(\{ size: 16 \}\)/);
  assert.match(js, /mini-games\/day\/reroll/);
  assert.doesNotMatch(js, /韭币/);
  assert.doesNotMatch(js, /coinAmountHtml\(MINI_DAY_REROLL_COST\)/);
});

test("opening SVG icons ship under assets/mini-games/opening", () => {
  for (const file of [
    "tier-steady.svg",
    "tier-balanced.svg",
    "tier-volatile.svg",
    "badge-selected-stamp.svg",
    "icon-refresh.svg",
    "icon-spotlight.svg",
    "metric-capital.svg",
    "metric-choices.svg",
    "metric-gallery.svg",
  ]) {
    assert.ok(existsSync(join(ROOT, "assets/mini-games/opening", file)), file);
    assert.match(js, new RegExp(file.replace(".", "\\.")));
  }
});

test("act clocks map onto vintage period badges", () => {
  assert.deepEqual(times, ["09:25", "09:40", "10:05", "11:15", "12:05", "13:05", "14:00", "14:30", "14:50", "15:00"]);
  assert.equal(periodOf("09:25").key, "auction");
  assert.equal(periodOf("10:05").key, "morning");
  assert.equal(periodOf("12:05").key, "noon");
  assert.equal(periodOf("13:05").key, "afternoon");
  assert.equal(periodOf("14:50").key, "closing");
  assert.equal(periodOf("15:00").key, "after");
  assert.match(js, /scene-headline/);
  assert.match(js, /time-badge/);
  assert.match(css, /\.time-badge--auction/);
  assert.match(css, /\.time-badge--morning/);
  assert.match(css, /#FCECC9/);
  assert.match(css, /#FCE6DE/);
});
