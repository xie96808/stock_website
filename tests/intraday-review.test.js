import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  INTRADAY_REVIEW_PRICE,
  DAOQIAN_TAGS,
  REVIEW_BOTS,
  classifyIntradayPattern,
  classifyReviewDaoqian,
  findBestTradeIndex,
  intradayDayVwapCents,
  intradayReviewCommentary,
  intradayReviewProBreakdown,
  legalReviewIndices,
  pickDefaultReviewTrade,
  replayIntradayTrades,
  reviewGradeJump,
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
  assert.match(screen, /id="intradayReviewBest"/);
  assert.match(screen, /看最优/);
  assert.equal(screen.includes("仅供本局复盘"), false);
  assert.equal(screen.includes("不改变结算与榜单"), false);
  const js = read("../js/intraday-review.js");
  assert.match(js, /coinAmountHtml/);
  assert.match(js, /from "\.\/unit-icons\.js"/);
  assert.match(js, /coinIconHtml/);
  assert.equal(js.includes("韭币不足"), false);
});

test("VWAP uses volume when present, otherwise the mean close", () => {
  assert.equal(intradayDayVwapCents([[1000, 1], [1200, 3]]), 1150);
  assert.equal(intradayDayVwapCents([[1000, 0], [1200, 0]]), 1100);
});

test("pattern labels follow open high low close and timing", () => {
  const v = Array.from({ length: 20 }, (_, i) => [i < 6 ? 1000 - i * 20 : 880 + (i - 6) * 18, 100]);
  assert.equal(classifyIntradayPattern(v), "早盘深 V");
  const fade = Array.from({ length: 20 }, (_, i) => [i < 8 ? 1000 + i * 20 : 1160 - (i - 8) * 18, 100]);
  assert.equal(classifyIntradayPattern(fade), "冲高回落");
  const up = Array.from({ length: 20 }, (_, i) => [1000 + i * 12, 100]);
  assert.equal(classifyIntradayPattern(up), "单边走强");
  const down = Array.from({ length: 20 }, (_, i) => [1200 - i * 12, 100]);
  assert.equal(classifyIntradayPattern(down), "单边阴跌");
  const flat = Array.from({ length: 20 }, () => [1000, 100]);
  assert.equal(classifyIntradayPattern(flat), "横盘织布");
});

test("free commentary is forum voice, deterministic, and does not leak the optimal minute", () => {
  const bars = Array.from({ length: 40 }, (_, i) => {
    const px = i < 12 ? 1000 - i * 4 : i < 28 ? 952 + (i - 12) * 10 : 1112 - (i - 28);
    return [px, 80 + (i % 5) * 10];
  });
  const trades = [{ side: "sell", index: 8, priceCents: bars[8][0] }];
  const a = intradayReviewCommentary({ bars, prevCloseCents: 1000, trades, playerNickname: "复盘测友" });
  const b = intradayReviewCommentary({ bars, prevCloseCents: 1000, trades, playerNickname: "复盘测友" });
  assert.equal(a.text, b.text);
  assert.deepEqual(a.comments, b.comments);
  assert.equal(a.comments.length, 3);
  assert.equal(a.header.includes("趣味道签"), false);
  assert.equal(a.header.includes("股吧热评"), false);
  assert.equal(a.text.includes("股吧热评"), false);
  assert.equal(a.header, `站内热评 · 【${a.tag}】`);
  assert.equal(a.comments[0].nick, "复盘测友");
  assert.equal(a.comments[0].op, true);
  assert.equal(REVIEW_BOTS.includes(a.comments[1].nick), true);
  assert.equal(REVIEW_BOTS.includes(a.comments[2].nick), true);
  assert.equal(a.tag, DAOQIAN_TAGS[a.kind]);
  assert.equal(/\d{1,2}:\d{2}/.test(a.body), false);
  assert.equal(a.body.includes("捕获率"), false);
  assert.equal(a.text.includes("理论最优"), false);
  assert.equal(classifyReviewDaoqian(bars, 1000, trades), "sold-early");
});

test("missing nickname falls back and bot floors stay on the official trio", () => {
  const bars = Array.from({ length: 16 }, (_, i) => [1000 + i * 8, 50]);
  const anon = intradayReviewCommentary({ bars, prevCloseCents: 1000, trades: [] });
  const guest = intradayReviewCommentary({ bars, prevCloseCents: 1000, trades: [], guest: true });
  assert.equal(anon.comments[0].nick, "本局玩家");
  assert.equal(guest.comments[0].nick, "神秘散户");
  assert.equal(anon.header.startsWith("站内热评"), true);
  for (const copy of [anon, guest]) {
    assert.equal(REVIEW_BOTS.includes(copy.comments[1].nick), true);
    assert.equal(REVIEW_BOTS.includes(copy.comments[2].nick), true);
    assert.equal(copy.comments[1].nick === copy.comments[0].nick, false);
  }
});

test("commentary heading uses the behavior tag, never the placeholder", () => {
  const samples = [
    { bars: Array.from({ length: 16 }, (_, i) => [1000 + i * 8, 50]), prev: 1000, trades: [] },
    { bars: Array.from({ length: 16 }, (_, i) => [1100 - i * 8, 50]), prev: 1100, trades: [] },
    {
      bars: Array.from({ length: 40 }, (_, i) => {
        const px = i < 12 ? 1000 - i * 4 : i < 28 ? 952 + (i - 12) * 10 : 1112 - (i - 28);
        return [px, 80];
      }),
      prev: 1000,
      trades: [{ side: "sell", index: 8, priceCents: 968 }],
    },
  ];
  for (const sample of samples) {
    const copy = intradayReviewCommentary({
      bars: sample.bars, prevCloseCents: sample.prev, trades: sample.trades, playerNickname: "复盘测友",
    });
    assert.equal(copy.header.includes("趣味道签"), false);
    assert.equal(copy.header.includes("股吧热评"), false);
    assert.equal(copy.header, `站内热评 · 【${copy.tag}】`);
    assert.equal(copy.comments.length, 3);
    assert.equal(copy.comments[0].nick, "复盘测友");
    assert.equal(copy.comments[0].op, true);
    assert.equal(copy.comments[0].reply, false);
    assert.equal(copy.comments[1].reply, true);
    assert.equal(copy.comments[2].reply, true);
    assert.equal(REVIEW_BOTS.includes(copy.comments[1].nick), true);
    assert.equal(REVIEW_BOTS.includes(copy.comments[2].nick), true);
    assert.equal(Object.values(DAOQIAN_TAGS).includes(copy.tag), true);
  }
});

test("sold-early copy follows whether the bounce peaked before 11:30", () => {
  const morning = Array.from({ length: 238 }, (_, i) => {
    const px = i < 20 ? 1000 - i : i < 70 ? 980 + (i - 20) * 3 : 1130 - Math.min(40, i - 70);
    return [Math.round(px), 100];
  });
  const afternoon = Array.from({ length: 238 }, (_, i) => {
    const px = i < 20 ? 1000 - i : i < 180 ? 980 + (i - 20) : 1140;
    return [Math.round(px), 100];
  });
  const sell = [{ side: "sell", index: 10, priceCents: morning[10][0] }];
  const am = intradayReviewCommentary({ bars: morning, prevCloseCents: 1000, trades: sell });
  const pm = intradayReviewCommentary({
    bars: afternoon, prevCloseCents: 1000, trades: [{ side: "sell", index: 10, priceCents: afternoon[10][0] }],
  });
  assert.equal(am.kind, "sold-early");
  assert.equal(pm.kind, "sold-early");
  assert.equal(am.comments.length, 3);
  assert.equal(pm.comments.length, 3);
  assert.equal(am.body.includes("午后"), false);
  assert.equal(/没过多久|转头/.test(am.body), true);
  assert.equal(pm.body.includes("没过多久"), false);
  assert.equal(pm.body.includes("转头主力反手就拉起来"), false);
  assert.equal(pm.body.includes("转头人家反手就拉起来"), false);
});

test("zero-trade commentary covers hold-win and hold-drop", () => {
  const up = Array.from({ length: 16 }, (_, i) => [1000 + i * 8, 50]);
  const down = Array.from({ length: 16 }, (_, i) => [1100 - i * 8, 50]);
  assert.equal(classifyReviewDaoqian(up, 1000, []), "hold-win");
  assert.equal(classifyReviewDaoqian(down, 1100, []), "hold-drop");
  const win = intradayReviewCommentary({ bars: up, prevCloseCents: 1000, trades: [] });
  const drop = intradayReviewCommentary({ bars: down, prevCloseCents: 1100, trades: [] });
  assert.equal(win.comments.length, 3);
  assert.equal(drop.comments.length, 3);
  assert.equal(win.header, "站内热评 · 【筹码焊死】");
  assert.equal(drop.header, "站内热评 · 【我不卖你就割不了我】");
});

test("findBestTradeIndex snaps to the highest-return legal minute", () => {
  const bars = flatBars(8, 1000);
  bars[5][0] = 1300;
  const trades = [{ side: "sell", index: 1, priceCents: 1000 }];
  const best = findBestTradeIndex({
    bars, prevCloseCents: 1000, stake: 1000, trades, tradeIndex: 0,
  });
  assert.equal(best, 5);
  const sim = simulateMovedTrade({
    bars, prevCloseCents: 1000, stake: 1000, trades, tradeIndex: 0, newBarIndex: best,
  });
  assert.equal(sim.priceCents, 1300);
});

test("paid breakdown names the optimal wave and never prints NaN", () => {
  const bars = [
    [1000, 10], [1100, 20], [900, 30], [1050, 10],
  ];
  const trades = [{ side: "sell", index: 3, priceCents: 1050 }];
  const pro = intradayReviewProBreakdown({
    bars, prevCloseCents: 1000, stake: 1000, trades, tradeIndex: 0,
  });
  assert.match(pro.planText, /理论最优/);
  assert.match(pro.planText, /卖/);
  assert.equal(pro.captureText.includes("NaN"), false);
  assert.equal(pro.vwapText.includes("NaN"), false);
  assert.match(pro.vwapText, /分时均价/);
  assert.equal(reviewGradeJump(0.0001, 0.005), "C → S");
  assert.equal(reviewGradeJump(0.005, 0.005), "S 级");
});
