import test from "node:test";
import assert from "node:assert/strict";
import { kingComparison, kingFrame, kingSummary } from "../js/mini-games.js";

const bars = prices => prices.map(p => [p, p, p, p, 1]);
const series = [10, 20, 50].map(start => bars(Array.from({length:20}, (_,i)=>start*(1+i/100))));

test("king comparison uses the same return scale and ignores all future candles", () => {
  const view = kingComparison(series);
  assert.equal(kingComparison(series.map(line => line.concat(bars([1000000])))), view);
  assert.equal(view.match(/\+19\.00%/g).length,3);
  assert.equal(new Set([...view.matchAll(/points="([^"]*)"/g)].map(m=>m[1])).size,1);
  assert.doesNotMatch(kingComparison(series.map(()=>bars(Array(20).fill(5)))), /NaN|Infinity/);
});

test("daily replay compares closes against candle 20, including all-negative rounds", () => {
  const q = { p: [[11,10,9,8,7],[9,9,9,9,9],[12,11,10,9,8]].map(future=>({
    b: bars([...Array(20).fill(10), ...future]),
  })) };
  const changes = day => kingFrame(q,day).map(row=>Math.round(row.change));
  assert.deepEqual(changes(1),[10,-10,20]);
  assert.deepEqual(changes(5),[-30,-10,-20]);
});

test("king report resets streak after skip, escapes stock names, and shows server points", () => {
  const history = [100,120,0,100,120].map(gain=>({gain, names:["<name>"], win:0, pick:gain?0:-1, change:1}));
  const view=kingSummary({history,score:440},700);
  assert.match(view,/最长连中<\/small><b>2 关/);
  assert.match(view,/440 分/);
  assert.match(view,/跳过/);
  assert.match(view,/&lt;name&gt;/);
  assert.doesNotMatch(view,/<name>/);
});
