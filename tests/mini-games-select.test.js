import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const js = readFileSync(new URL("../js/mini-games.js", import.meta.url), "utf8");

test("day selection keeps mixed batches and drops the full 18-stock browse", () => {
  assert.doesNotMatch(js, /全部 /);
  assert.doesNotMatch(js, /browseStocks/);
  assert.doesNotMatch(js, /drawBatches/);
  assert.match(js, /换一批（首次免费）/);
  assert.match(js, /coinAmountHtml\(MINI_DAY_REROLL_COST\)/);
  assert.match(js, /mini-games\/day\/reroll/);
  assert.doesNotMatch(js, /韭币/);
});
