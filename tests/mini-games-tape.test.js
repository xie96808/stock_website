import test from "node:test";
import assert from "node:assert/strict";
import { tapeChartHtml, tapeReviewHtml } from "../js/mini-day-tape.js";

const tape = {
  prevClose: 1000,
  lastFen: 1040,
  highFen: 1060,
  lowFen: 980,
  closeFen: 1040,
  points: [
    { t: "09:25", fen: 1010, act: 0 },
    { t: "09:40", fen: 980, act: 1 },
    { t: "10:05", fen: 1040, act: 2 },
  ],
  marks: [
    { i: 0, t: "09:25", fen: 1010, side: "buy", shares: 1000 },
    { i: 1, t: "09:40", fen: 980, side: "sell", shares: 1000 },
  ],
};

test("mini tape chart draws prev-close, live price and buy/sell marks", () => {
  const html = tapeChartHtml(tape);
  assert.match(html, /昨收/);
  assert.match(html, /10\.40/);
  assert.match(html, /\+4\.00%/);
  assert.match(html, />买</);
  assert.match(html, />卖</);
  assert.match(html, /#C84B31/);
  assert.match(html, /#2E7D4F/);
  assert.doesNotMatch(html, /韭币/);
});

test("late-session high buy marks drop below the point so they miss the live price", () => {
  const html = tapeChartHtml({
    prevClose: 1000,
    lastFen: 1012,
    highFen: 1040,
    lowFen: 980,
    closeFen: 1012,
    points: [
      { t: "09:25", fen: 1004, act: 0 },
      { t: "14:30", fen: 1040, act: 7 },
      { t: "14:50", fen: 1012, act: 8 },
    ],
    marks: [{ i: 7, t: "14:30", fen: 1040, side: "buy", shares: 1000 }],
  });
  const mark = html.match(/<g class="mg-tape-mark is-buy">[\s\S]*?<\/g>/)[0];
  const cy = Number(mark.match(/cy="([\d.]+)"/)[1]);
  const ty = Number(mark.match(/ y="([\d.]+)"/)[1]);
  assert.ok(ty > cy, "buy label should sit below a late high point");
});

test("settlement tape card titles the full-day review", () => {
  const html = tapeReviewHtml(tape);
  assert.match(html, /今日分时与买卖点/);
  assert.match(html, /09:25/);
  assert.match(html, /15:00/);
  assert.match(html, /高 /);
  assert.match(html, /低 /);
  assert.match(html, /收 /);
});
