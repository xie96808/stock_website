import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  INTRADAY_BAR_COUNT,
  INTRADAY_BAR_MS,
  INTRADAY_BARS_PER_SECOND,
  INTRADAY_GRADE_SCALE,
  INTRADAY_TIMES,
  TRADE_REJECT,
  applyTrade,
  barIndexAt,
  calcIntradayGrade,
  createPosition,
  formatReturnPct,
  intradayCoinSettlement,
  intradayReturnPpm,
  intradaySellAdvice,
  pickIntradaySession,
  playbackFrame,
  playShouldSettle,
  positionHint,
  settleIntraday,
} from "../shared/intraday.js";
import { stakeSettlement } from "../shared/stake.js";
import {
  INTRADAY_SPLIT_COLOR,
  INTRADAY_SPLIT_NUMBER,
  buildIntradayOption,
  formatAxisPrice,
  intradayFrameGeometry,
  intradaySeriesPatch,
} from "../js/intraday-chart.js";
import { bollinger, macd, rsi, vwapApprox } from "../js/intraday-indicators.js";
import { CLEAN_PRICE_BOTTOM, CLEAN_VOLUME_TOP } from "../js/kline-option.js";
import { planStart, START_PLAN, GUEST_AUTH_REASON } from "../js/guest-play-pure.js";
import { exitSheetCopy, backSpecFor } from "../js/nav-back.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("a full session is 238 prints and skips the auction gaps", () => {
  assert.equal(INTRADAY_TIMES.length, INTRADAY_BAR_COUNT);
  assert.equal(INTRADAY_TIMES[0], "09:31");
  assert.equal(INTRADAY_TIMES.includes("09:30"), false);
  assert.equal(INTRADAY_TIMES.includes("13:00"), false);
  assert.equal(INTRADAY_TIMES.includes("14:58"), false);
  assert.equal(INTRADAY_TIMES.includes("14:59"), false);
  assert.equal(INTRADAY_TIMES.at(-1), "15:00");
  assert.equal(INTRADAY_TIMES[119], "11:30");
  assert.equal(INTRADAY_TIMES[120], "13:01");
  assert.equal(INTRADAY_BARS_PER_SECOND, 8);
  assert.equal(INTRADAY_BAR_MS, 125);
});

test("playback shows each bar for 125ms and the line can sit between closes", () => {
  assert.equal(barIndexAt(0), 0);
  assert.equal(barIndexAt(124), 0);
  assert.equal(barIndexAt(125), 1);
  assert.equal(barIndexAt(237 * 125), 237);
  assert.equal(playShouldSettle(237 * 125), false);
  assert.equal(playShouldSettle(238 * 125), true);
  const mid = playbackFrame(62);
  assert.equal(mid.index, 0);
  assert.ok(mid.progress > 0 && mid.progress < 1);
  assert.equal(mid.settled, false);
  assert.equal(playbackFrame(238 * 125).settled, true);
});

test("one lot is fixed at the previous close; a higher price cannot buy", () => {
  const pos = createPosition(1000);
  assert.equal(pos.shares, 1);
  assert.equal(pos.cashCents, 1000);
  const blocked = applyTrade(pos, { side: "buy", priceCents: 1001, index: 3 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "cash");
  assert.equal(TRADE_REJECT.cash.includes("一整份"), true);
  assert.equal(pos.shares, 1);
  const debt = applyTrade(pos, { side: "buy", priceCents: 1100, index: 3, allowDebt: true });
  assert.equal(debt.ok, true);
  assert.equal(debt.pos.shares, 2);
  assert.equal(debt.pos.cashCents, -100);
  const atFill = settleIntraday(debt.pos, 1100);
  const held = settleIntraday(pos, 1100);
  assert.equal(atFill.start, 2000);
  assert.equal(atFill.end, held.end);
  assert.equal(atFill.tReturn, 100 / 2000);
  const later = settleIntraday(debt.pos, 1200);
  assert.equal(later.end, -100 + 2400);
  assert.ok(later.tReturn > settleIntraday(pos, 1200).tReturn);
  const bought = applyTrade(pos, { side: "buy", priceCents: 900, index: 4 });
  assert.equal(bought.ok, true);
  assert.equal(bought.pos.shares, 2);
  assert.equal(bought.pos.cashCents, 100);
  const full = applyTrade(bought.pos, { side: "buy", priceCents: 50, index: 5 });
  assert.equal(full.reason, "full");
});

test("T+0: a share bought this bar can be sold this bar, down to empty", () => {
  let pos = createPosition(1000);
  pos = applyTrade(pos, { side: "buy", priceCents: 1000, index: 1 }).pos;
  pos = applyTrade(pos, { side: "sell", priceCents: 1100, index: 1 }).pos;
  assert.equal(pos.shares, 1);
  assert.equal(pos.cashCents, 1100);
  pos = applyTrade(pos, { side: "sell", priceCents: 1100, index: 2 }).pos;
  assert.equal(pos.shares, 0);
  assert.equal(applyTrade(pos, { side: "sell", priceCents: 1100, index: 3 }).reason, "empty");
});

test("settlement compares T against doing nothing on the same asset base", () => {
  let pos = createPosition(1000);
  pos = applyTrade(pos, { side: "sell", priceCents: 1100, index: 10 }).pos;
  pos = applyTrade(pos, { side: "buy", priceCents: 900, index: 20 }).pos;
  const result = settleIntraday(pos, 1000);
  assert.equal(result.start, 2000);
  assert.equal(result.end, 1000 + 1100 - 900 + 1000);
  assert.equal(result.holdEnd, 2000);
  assert.equal(result.tReturn, 200 / 2000);
  assert.equal(result.holdReturn, 0);
  assert.equal(result.alpha, 0.1);
  assert.equal(formatReturnPct(result.tReturn), "+10.00%");
  assert.equal(formatReturnPct(result.holdReturn), "+0.00%");
  assert.equal(formatReturnPct(-0.125), "-12.50%");
});

test("the day is drawn first, then a stock that is complete that day", () => {
  const index = {
    dates: ["2026-12-02", "2026-12-03"],
    names: { A: "甲", B: "乙" },
    pool: [
      ["A", "2026-12-02", 100],
      ["B", "2026-12-02", 200],
      ["A", "2026-12-03", 300],
    ],
  };
  const calls = [0, 0.6];
  const picked = pickIntradaySession(index, () => calls.shift());
  assert.deepEqual(picked, { code: "B", date: "2026-12-02", prevCloseCents: 200, name: "乙" });
});

test("hint matches the starting lot, and guests cannot open this mode", () => {
  const pos = createPosition(1000);
  assert.equal(positionHint(pos, 1000), "每次一整份 · 持仓 1 份 · 现金可再买 1 份");
  assert.equal(positionHint(pos, 1200), "每次一整份 · 持仓 1 份 · 现金不够再买");
  const guest = { guestGamesLeft: 1 };
  assert.equal(planStart({ kind: "intraday", enabled: true, status: "guest", guest }).startsWith("register"), true);
  assert.equal(planStart({ kind: "intraday", enabled: true, status: "anonymous", guest: null }), START_PLAN.LOGIN);
  assert.equal(planStart({ kind: "intraday", enabled: true, status: "authenticated", guest: null }), START_PLAN.PLAY);
  assert.equal(GUEST_AUTH_REASON.FEATURE, "guest-feature");
});

test("the chart option hides the name and the date", () => {
  const bars = Array.from({ length: 238 }, (_, i) => [1000 + i, 10 + i]);
  const option = buildIntradayOption({
    bars,
    index: 2,
    prevCloseCents: 1000,
    trades: [{ side: "buy", index: 1, priceCents: 1001 }],
    colors: { up: "#e05252", down: "#3db86a", ink: "#111", mute: "#888", line: "#ddd", paper: "#fff", series: "#2f6f9f" },
  });
  const dumped = JSON.stringify(option);
  assert.equal(dumped.includes("贵州"), false);
  assert.equal(dumped.includes("2026"), false);
  assert.equal(option.series[0].data.length, 3);
  assert.equal(option.series[1].name, "成交量");
  assert.equal(option.series[1].data.length, 238);
  assert.equal(option.grid[0].bottom, CLEAN_PRICE_BOTTOM);
  assert.equal(option.grid[1].top, CLEAN_VOLUME_TOP);
  assert.equal(option.yAxis[0].splitNumber, INTRADAY_SPLIT_NUMBER);
  assert.equal(option.yAxis[0].splitLine.lineStyle.color, INTRADAY_SPLIT_COLOR);
  assert.equal(option.series[0].areaStyle.color.type, "linear");
  assert.equal(option.animationDurationUpdate, 0);
  const patch = intradaySeriesPatch(option);
  assert.equal(patch.animation, false);
  assert.equal(patch.xAxis, undefined);
  assert.equal(patch.series[0].data.length, option.series[0].data.length);
  assert.equal(option.series[0].markLine.data.some((d) => d.label && d.label.formatter === "昨收" && d.label.position === "insideEndTop" && d.lineStyle.type === "dashed"), true);
  assert.equal(option.series[0].markLine.data.some((d) => d.yAxis === 10), true);
  assert.equal(formatAxisPrice(12.8142), "12.81");
  assert.equal(formatAxisPrice(1481.78), "1482");
  assert.equal(option.yAxis[0].axisLabel.formatter(12.8142), "12.81");
});

test("the mode card is a full-width row and the play screen has no hold or fast-forward", () => {
  const html = read("../index.html");
  const list = html.slice(html.indexOf('id="playModesList"'), html.indexOf('id="playModesFoot"'));
  assert.ok(list.indexOf('id="stakeModeCard"') < list.indexOf('id="intradayModeCard"'));
  assert.ok(list.indexOf('id="intradayModeCard"') < list.indexOf('id="classicModeCard"'));
  assert.equal(list.includes('id="playModesTiles"'), false);
  const intradayCard = html.slice(html.indexOf('id="intradayModeCard"'), html.indexOf('id="classicFoldToggle"'));
  assert.equal(/lane-cost-n">20</.test(intradayCard), false);
  assert.match(intradayCard, /固定 200 韭币/);
  assert.match(html, /id="stakeModeCard"[\s\S]*?<strong>韭币局（日 K）<\/strong>/);
  assert.match(html, /id="intradayModeCard"[\s\S]*?<strong>韭币局（分时）<\/strong>/);
  assert.match(html, /id="intradayModeCard"[\s\S]*?lane-fold/);
  const screen = html.slice(html.indexOf('id="intradayScreen"'), html.indexOf('id="resultScreen"'));
  assert.match(screen, /退出对局|data-sg-back="intraday"/);
  assert.match(screen, /id="intradayBuyBtn"[\s\S]*买入/);
  assert.match(screen, /id="intradaySellBtn"[\s\S]*卖出/);
  assert.equal(screen.includes("观望"), false);
  assert.equal(screen.includes("快进"), false);
  assert.match(screen, /再来一局/);
  assert.equal(screen.includes("再来一局 · 20"), false);
  assert.match(screen, /id="intradayGradeLetter"/);
  assert.equal(screen.includes("三十分之一"), false);
  assert.equal(screen.includes("intradayGradeScale"), false);
  assert.match(screen, /当天分时与买卖点总结/);
  assert.match(screen, /id="intradaySuggest"/);
  assert.match(screen, /id="intradayReview"/);
  assert.ok(screen.indexOf('id="intradaySettleChart"') < screen.indexOf('id="intradayReview"'));
  assert.ok(screen.indexOf('id="intradayReview"') < screen.indexOf('id="intradaySuggest"'));
  assert.match(screen, /id="intradayIndicator"[\s\S]*?<option value="" selected>关闭<\/option>/);
  assert.match(html, /id="intradayStakeSheet"/);
  assert.match(html, /id="intradayStakeReels"/);
  assert.match(html, /id="intradayStakeActual"/);
  assert.match(html, /固定投入 <b>200<\/b> 韭币/);
  assert.match(html, /data-v="5">5倍/);
  assert.match(html, /data-v="100">100倍/);
  assert.match(html, /class="result-hero intraday-result-hero"/);
  assert.match(html, /class="grade-title-row">\s*<div class="grade-title" id="intradayGradeTitle">/);
  assert.match(html, /id="intradayGradeVerdict"/);
  assert.equal(html.includes('id="intradayStakeInput"'), false);
  assert.equal(exitSheetCopy({ intraday: true }).includes("不退"), true);
  assert.equal(backSpecFor("intraday").parent.label, "玩法选择");
  assert.equal(backSpecFor("intraday-result").parent.label, "玩法选择");
});

const COLORS = { up: "#e05252", down: "#3db86a", ink: "#111", mute: "#888", line: "#ddd", paper: "#fff", series: "#2f6f9f", accent: "#a24b2d" };

test("buy and sell marks stay on the line while it is still playing", () => {
  const bars = Array.from({ length: 238 }, (_, i) => [1000 + (i % 5), 100 + i]);
  const trades = [
    { side: "buy", index: 1, priceCents: 1001 },
    { side: "sell", index: 2, priceCents: 1002 },
  ];
  const playing = buildIntradayOption({
    bars, index: 2, progress: 2.4, prevCloseCents: 1000, trades, showNow: true, colors: COLORS,
  });
  const names = playing.series[0].markPoint.data.map((d) => d.name).sort();
  assert.deepEqual(names, ["买", "卖"]);
  const dot = playing.series.find((s) => s.name === "现价");
  assert.equal(dot.data.length, 1);
  const settled = buildIntradayOption({
    bars, index: 237, progress: 238, prevCloseCents: 1000, trades, showNow: false, colors: COLORS,
  });
  assert.deepEqual(settled.series[0].markPoint.data.map((d) => d.name).sort(), ["买", "卖"]);
  assert.equal(settled.series.find((s) => s.name === "现价").data.length, 0);
});

test("the flowing line and indicators do not draw minutes that have not finished", () => {
  const bars = Array.from({ length: 238 }, (_, i) => [1000 + i, 10 + (i % 7)]);
  const frame = intradayFrameGeometry(bars, 1000, 5.2);
  assert.equal(frame.tradeIndex, 5);
  assert.equal(frame.revealed, 5);
  assert.ok(Math.max(...frame.points.map((p) => p[0])) <= 5.2);
  const option = buildIntradayOption({
    bars, progress: 5.2, prevCloseCents: 1000, indicator: "macd", showNow: true, colors: COLORS,
  });
  const dif = option.series.find((s) => s.name === "DIF");
  assert.equal(dif.data.length, 5);
  const vol = option.series.find((s) => s.name === "成交量").data;
  assert.equal(vol[4].value, bars[4][1]);
  assert.ok(vol[5].value < bars[5][1]);
  assert.equal(vol[6], null);
  const closed = buildIntradayOption({
    bars, index: 4, prevCloseCents: 1000, showNow: true, colors: COLORS,
  });
  const extra = closed.series.map((s) => s.name).filter((n) => !["价格", "成交量", "现价"].includes(n));
  assert.deepEqual(extra, []);
});

test("close/volume indicators are causal", () => {
  const closes = Array.from({ length: 40 }, (_, i) => 10 + Math.sin(i / 3));
  const vols = Array.from({ length: 40 }, (_, i) => 100 + i);
  for (const fn of [
    (c, v) => vwapApprox(c, v),
    (c) => rsi(c),
    (c) => macd(c).dif,
    (c) => bollinger(c).mid,
  ]) {
    const full = fn(closes, vols);
    const part = fn(closes.slice(0, 18), vols.slice(0, 18));
    assert.equal(part.length, 18);
    for (let i = 0; i < part.length; i += 1) {
      if (part[i] == null) assert.equal(full[i], null);
      else assert.ok(Math.abs(part[i] - full[i]) < 1e-9);
    }
  }
});

test("one-day grades are the 30-day floors divided by 30", () => {
  assert.equal(INTRADAY_GRADE_SCALE, 30);
  assert.equal(calcIntradayGrade(0.12 / 30).letter, "S");
  assert.equal(calcIntradayGrade(0.12 / 30).title, "交易之神");
  assert.equal(calcIntradayGrade(0.05 / 30).letter, "A");
  assert.equal(calcIntradayGrade(0.05 / 30).title, "技术流玩家");
  assert.equal(calcIntradayGrade(0.01 / 30).letter, "B");
  assert.equal(calcIntradayGrade(0.01 / 30).title, "稳健操盘手");
  assert.equal(calcIntradayGrade(0).letter, "C");
  assert.equal(calcIntradayGrade(0).title, "韭菜培育中");
  assert.equal(calcIntradayGrade(-0.05 / 30).letter, "C");
  assert.equal(calcIntradayGrade(-0.05 / 30 - 0.0001).letter, "D");
  assert.equal(calcIntradayGrade(-0.01).title, "慈善韭菜");
});

test("coin payout uses the 做 T return, not the alpha versus holding", () => {
  const held = settleIntraday(createPosition(1000), 1100);
  assert.equal(held.tReturn, 0.05);
  assert.equal(held.alpha, 0);
  const coin = intradayCoinSettlement(100, held.tReturn);
  assert.deepEqual(coin, stakeSettlement(100, intradayReturnPpm(held.tReturn)));
  assert.equal(coin.payout, 105);
  assert.equal(stakeSettlement(100, intradayReturnPpm(held.alpha)).payout, 100);
});

test("the sell note names the best minute under the one-lot rules", () => {
  const times = ["09:31", "09:32", "09:33"];
  const swing = intradaySellAdvice({
    bars: [[1100, 1], [900, 1], [1000, 1]],
    prevCloseCents: 1000,
    trades: [{ side: "sell", index: 2, priceCents: 1000 }],
    times,
  });
  assert.equal(swing.plan.kind, "sell-buy");
  assert.equal(swing.plan.sell, 0);
  assert.equal(swing.plan.buy, 1);
  assert.match(swing.text, /09:31/);
  assert.match(swing.text, /09:32/);
  assert.match(swing.text, /09:33 卖出/);
  const flat = intradaySellAdvice({
    bars: [[1000, 1], [1000, 1], [1000, 1]],
    prevCloseCents: 1000,
    trades: [],
    times,
  });
  assert.equal(flat.plan.kind, "hold");
  assert.match(flat.text, /拿着底仓/);
  assert.match(flat.text, /你也没有卖/);
});
