import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  INTRADAY_REVIEW_PRICE,
  legalReviewIndices,
  pickDefaultReviewTrade,
  replayIntradayTrades,
  reviewHeadline,
  simulateMovedTrade,
  snapReviewIndex,
} from "../shared/intradayReview.js";
import { createPosition, applyTrade, settleIntraday } from "../shared/intraday.js";
import { buildIntradayOption } from "../js/intraday-chart.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

function barsFrom(closes) {
  return closes.map((c, i) => [c, 10 + i]);
}

function flatBars(n, price = 1000) {
  return Array.from({ length: n }, () => [price, 100]);
}

test("review price is 20", () => {
  assert.equal(INTRADAY_REVIEW_PRICE, 20);
});

test("single-trade window is the whole session, snapped to a legal minute", () => {
  const bars = flatBars(8, 1000);
  bars[5][0] = 1200;
  const trades = [{ side: "sell", index: 2, priceCents: 1000 }];
  const legal = legalReviewIndices({
    bars, prevCloseCents: 1000, trades, tradeIndex: 0,
  });
  assert.deepEqual(legal, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(snapReviewIndex(5.4, legal), 5);
  const sim = simulateMovedTrade({
    bars, prevCloseCents: 1000, stake: 1000, trades, tradeIndex: 0, newBarIndex: 5,
  });
  assert.equal(sim.ok, true);
  assert.equal(sim.snappedIndex, 5);
  assert.equal(sim.priceCents, 1200);
  const orig = replayIntradayTrades(1000, bars, trades);
  const moved = replayIntradayTrades(1000, bars, [{ side: "sell", index: 5 }]);
  assert.equal(sim.originalResult.tReturn, orig.result.tReturn);
  assert.equal(sim.simulatedResult.tReturn, moved.result.tReturn);
  assert.equal(sim.tReturnDeltaPp, (moved.result.tReturn - orig.result.tReturn) * 100);
  assert.equal(sim.coinDelta, sim.simulatedMoney.net - sim.originalMoney.net);
});

test("multi-trade window stays strictly between neighbors", () => {
  const bars = flatBars(12, 1000);
  const trades = [
    { side: "sell", index: 2, priceCents: 1000 },
    { side: "buy", index: 8, priceCents: 1000 },
  ];
  const sellLegal = legalReviewIndices({
    bars, prevCloseCents: 1000, trades, tradeIndex: 0,
  });
  assert.equal(sellLegal[0], 0);
  assert.equal(sellLegal.at(-1), 7);
  assert.equal(sellLegal.includes(8), false);
  const buyLegal = legalReviewIndices({
    bars, prevCloseCents: 1000, trades, tradeIndex: 1,
  });
  assert.equal(buyLegal[0], 3);
  assert.equal(buyLegal.at(-1), 11);
  assert.equal(buyLegal.includes(2), false);
});

test("cash and share limits drop illegal minutes even inside the neighbor window", () => {
  const bars = flatBars(10, 1000);
  bars[1][0] = 900;
  bars[4][0] = 1500;
  bars[7][0] = 800;
  // Start: 1 share + 1000 cash. Buy at 1 (900) → 2 shares, 100 cash.
  // Later buy would be illegal anyway (full). Move the buy to minute 4 at 1500: cash 1000 < 1500.
  const trades = [{ side: "buy", index: 1, priceCents: 900 }];
  const legal = legalReviewIndices({
    bars, prevCloseCents: 1000, trades, tradeIndex: 0,
  });
  assert.equal(legal.includes(1), true);
  assert.equal(legal.includes(4), false);
  const snapped = simulateMovedTrade({
    bars, prevCloseCents: 1000, stake: 1000, trades, tradeIndex: 0, newBarIndex: 4,
  });
  assert.equal(snapped.ok, true);
  assert.notEqual(snapped.snappedIndex, 4);
  assert.equal(legal.includes(snapped.snappedIndex), true);
});

test("moving a buy cannot make a later trade illegal", () => {
  const bars = flatBars(10, 1000);
  bars[2][0] = 900;
  bars[3][0] = 1000;
  bars[6][0] = 1100;
  // buy at 2 (900) leaves 100 cash; sell at 6 is fine.
  // If buy moves to 3 at 1000, cash becomes 0, sell still legal.
  const trades = [
    { side: "buy", index: 2, priceCents: 900 },
    { side: "sell", index: 6, priceCents: 1100 },
  ];
  const legal = legalReviewIndices({
    bars, prevCloseCents: 1000, trades, tradeIndex: 0,
  });
  assert.equal(legal.includes(2), true);
  assert.equal(legal.includes(3), true);
  const sim = simulateMovedTrade({
    bars, prevCloseCents: 1000, stake: 2000, trades, tradeIndex: 0, newBarIndex: 3,
  });
  assert.equal(sim.ok, true);
  assert.equal(sim.snappedIndex, 3);
});

test("default trade prefers the one with the most upside", () => {
  const bars = flatBars(10, 1000);
  bars[4][0] = 1400;
  const trades = [
    { side: "sell", index: 1, priceCents: 1000 },
    { side: "buy", index: 6, priceCents: 1000 },
  ];
  const pick = pickDefaultReviewTrade({
    bars, prevCloseCents: 1000, stake: 1000, trades,
  });
  assert.equal(pick, 0);
  assert.equal(reviewHeadline(trades), "如果晚点卖，这局能多赚多少？");
  assert.equal(reviewHeadline([{ side: "buy", index: 1 }]), "如果换个时机出手，能多赚多少？");
});

test("replay matches the live settle maths", () => {
  const bars = barsFrom([1000, 1100, 900, 1000]);
  const trades = [
    { side: "sell", index: 1, priceCents: 1100 },
    { side: "buy", index: 2, priceCents: 900 },
  ];
  const replayed = replayIntradayTrades(1000, bars, trades);
  let pos = createPosition(1000);
  pos = applyTrade(pos, { side: "sell", priceCents: 1100, index: 1 }).pos;
  pos = applyTrade(pos, { side: "buy", priceCents: 900, index: 2 }).pos;
  const settled = settleIntraday(pos, 1000);
  assert.equal(replayed.ok, true);
  assert.equal(replayed.result.tReturn, settled.tReturn);
});

test("settle chart draws a hollow simulated mark and a shaded band", () => {
  const bars = Array.from({ length: 238 }, (_, i) => [1000 + (i % 5), 100 + i]);
  const option = buildIntradayOption({
    bars,
    index: 237,
    progress: 238,
    prevCloseCents: 1000,
    trades: [{ side: "sell", index: 20, priceCents: bars[20][0] }],
    showNow: false,
    colors: { up: "#e05252", down: "#3db86a", ink: "#111", mute: "#888", line: "#ddd", paper: "#fff", series: "#2f6f9f", accent: "#a24b2d" },
    review: { side: "sell", actualIndex: 20, simIndex: 40, simPriceCents: bars[40][0] },
  });
  const marks = option.series[0].markPoint.data;
  const hollow = marks.find((d) => d.name === "拟卖");
  assert.ok(hollow);
  assert.equal(hollow.itemStyle.color, "transparent");
  assert.equal(hollow.coord[0], 40);
  assert.equal(option.series[0].markArea.data[0][0].xAxis, 20);
  assert.equal(option.series[0].markArea.data[0][1].xAxis, 40);
});

test("settlement markup puts the review between the chart and the free advice", () => {
  const html = read("../index.html");
  const screen = html.slice(html.indexOf('id="intradaySettle"'), html.indexOf('id="resultScreen"'));
  const chartAt = screen.indexOf('id="intradaySettleChart"');
  const reviewAt = screen.indexOf('id="intradayReview"');
  const suggestAt = screen.indexOf('id="intradaySuggest"');
  assert.ok(chartAt > 0 && reviewAt > chartAt && suggestAt > reviewAt);
  assert.match(screen, /id="intradayReviewUnlock"/);
  assert.match(screen, /id="intradayReviewSlider"/);
  assert.equal(screen.includes("仅供本局复盘"), false);
  assert.equal(screen.includes("不改变结算与榜单"), false);
  const js = read("../js/intraday-review.js");
  assert.match(js, /coinAmountHtml/);
  assert.match(js, /from "\.\/unit-icons\.js"/);
  assert.match(js, /coinIconHtml/);
  assert.equal(js.includes("韭币不足"), false);
});
