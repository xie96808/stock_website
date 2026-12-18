import test from "node:test";
import assert from "node:assert/strict";
import { shareComment } from "../../js/pvp/share-comment.js";

test("daily titles follow the current actions, not the rating", () => {
  const view = {mode:"daily", me:{outcome:"win"}, resolvedActions:["buy","sell","buy","sell"]
    .map((opponent,i) => ({me:i ? "hold" : "buy", opponent}))};
  const result = shareComment(view);
  assert.deepEqual(result.titles, ["一买到底","波段选手"]);
  assert.match(result.quote, /捂着/);
  view.me.ratingDelta = 50;
  assert.deepEqual(shareComment(view),result);
});

test("intraday tracks first orders and distinguishes missing data from holding", () => {
  const view = {mode:"intraday",me:{trades:[{side:"buy"},{side:"sell"}]},
    opponent:{trades:[{side:"sell"},{side:"buy"}]}};
  assert.match(shareComment(view).quote,/卖给我/);
  view.me.trades = [];
  assert.equal(shareComment(view).titles[0],"底仓钉子户");
  delete view.me.trades;
  assert.equal(shareComment(view).titles[0],null);
  view.terminal = {reason:"forfeit"};
  assert.deepEqual(shareComment(view).titles,[]);
});

test("intraday quips distinguish selling early, escaping a drop and negative alpha", () => {
  const view = {mode:"intraday", me:{trades:[{side:"buy",index:0},{side:"sell",index:1}],alpha:-0.01},
    opponent:{trades:[{side:"buy"}]}, market:{bars:[[1010],[1000],[1030]]}};
  assert.match(shareComment(view).quote, /谢我/);
  view.market.bars[2][0]=970;
  assert.match(shareComment(view).quote, /跑了/);
  view.market.bars[2][0]=1000;
  assert.match(shareComment(view).quote, /不做这个T/);
});

test("daily cash and intraday holding quips are distinct and omit full stops", () => {
  const daily = {mode:"daily",me:{outcome:"win"},resolvedActions:[{me:"hold",opponent:"buy"}]};
  assert.equal(shareComment(daily).quote,"空仓居然赢了");
  const intra = {mode:"intraday",me:{outcome:"win",trades:[]},opponent:{trades:[{side:"sell"}]}};
  assert.match(shareComment(intra).quote,/底仓/);
  for(const v of [daily,intra]) for(const reason of ["afk","completed_return","completed_drawdown"]) {
    assert.doesNotMatch(shareComment({...v,terminal:{reason}}).quote,/[。.]/);
  }
});
