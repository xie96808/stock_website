import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  INTRADAY_BAR_COUNT,
  INTRADAY_BAR_MS,
  INTRADAY_CREATE_COST,
  INTRADAY_TIMES,
  TRADE_REJECT,
  applyTrade,
  barIndexAt,
  createPosition,
  formatReturnPct,
  pickIntradaySession,
  playShouldSettle,
  positionHint,
  intradaySettlementBody,
  replayIntradaySettlement,
  returnBps,
  settleIntraday,
} from "../shared/intraday.js";
import { buildIntradayOption, formatAxisPrice } from "../js/intraday-chart.js";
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
  assert.equal(INTRADAY_BAR_MS, 250);
});

test("playback shows each bar for 250ms and settles after the last one", () => {
  assert.equal(barIndexAt(0), 0);
  assert.equal(barIndexAt(249), 0);
  assert.equal(barIndexAt(250), 1);
  assert.equal(barIndexAt(237 * 250), 237);
  assert.equal(playShouldSettle(237 * 250), false);
  assert.equal(playShouldSettle(238 * 250), true);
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
  assert.equal(INTRADAY_CREATE_COST, 20);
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
  assert.equal(option.series[0].markLine.data.some((d) => d.label && d.label.formatter === "昨收" && d.label.position === "insideEndTop"), true);
  assert.equal(option.series[0].markLine.data.some((d) => d.yAxis === 10), true);
  assert.equal(formatAxisPrice(12.8142), "12.81");
  assert.equal(formatAxisPrice(1481.78), "1482");
  assert.equal(option.yAxis[0].axisLabel.formatter(12.8142), "12.81");
});

test("the mode card is a full-width row and the play screen has no hold or fast-forward", () => {
  const html = read("../index.html");
  const list = html.slice(html.indexOf('id="playModesList"'), html.indexOf('id="playModesFoot"'));
  assert.ok(list.indexOf('id="classicModeCard"') < list.indexOf('id="intradayModeCard"'));
  assert.equal(list.includes('id="playModesTiles"'), false);
  assert.match(html, /id="intradayModeCard"[\s\S]*?lane-cost-n">20</);
  assert.match(html, /id="intradayModeCard"[\s\S]*?<strong>分时做 T<\/strong>/);
  assert.match(html, /id="intradayModeCard"[\s\S]*?lane-fold/);
  const screen = html.slice(html.indexOf('id="intradayScreen"'), html.indexOf('id="resultScreen"'));
  assert.match(screen, /退出对局|data-sg-back="intraday"/);
  assert.match(screen, /id="intradayBuyBtn"[\s\S]*买入/);
  assert.match(screen, /id="intradaySellBtn"[\s\S]*卖出/);
  assert.equal(screen.includes("观望"), false);
  assert.equal(screen.includes("快进"), false);
  assert.match(screen, /再来一局 · 20 韭币/);
  assert.equal(exitSheetCopy({ intraday: true }).includes("不退"), true);
  assert.equal(backSpecFor("intraday").parent.label, "玩法选择");
  assert.equal(backSpecFor("intraday-result").parent.label, "玩法选择");
});

test("settlement replay follows the same rules as the result screen", () => {
  let pos = createPosition(1000);
  pos = applyTrade(pos, { side: "buy", priceCents: 1000, index: 0 }).pos;
  pos = applyTrade(pos, { side: "sell", priceCents: 1100, index: 1 }).pos;
  const close = 1200;
  const seen = settleIntraday(pos, close);
  const body = intradaySettlementBody({
    stockCode: "600000",
    tradeDate: "2024-06-03",
    prevCloseCents: 1000,
    closeCents: close,
    trades: pos.trades,
  });
  assert.equal(Object.hasOwn(body, "tReturn"), false);
  const replayed = replayIntradaySettlement(body);
  assert.equal(replayed.ok, true);
  assert.deepEqual(replayed.result, seen);
  assert.equal(replayed.tradeCount, 2);
  assert.equal(replayed.buyCount, 1);
  assert.equal(replayed.sellCount, 1);
  assert.equal(returnBps(seen.alpha) > 0, true);
});

test("replay rejects a tape the rules would not allow", () => {
  const bad = [
    { prevCloseCents: 1000, closeCents: 1000, trades: [{ side: "buy", priceCents: 1000, index: 0 }, { side: "buy", priceCents: 1000, index: 1 }] },
    { prevCloseCents: 1000, closeCents: 1000, trades: [{ side: "sell", priceCents: 1000, index: 2 }, { side: "buy", priceCents: 1000, index: 1 }] },
    { prevCloseCents: 1000, closeCents: 1000, trades: [{ side: "sell", priceCents: 1000, index: 0 }, { side: "sell", priceCents: 1000, index: 1 }] },
    { prevCloseCents: 0, closeCents: 1000, trades: [] },
    { prevCloseCents: 1000, closeCents: 1000, trades: new Array(477).fill({ side: "buy", priceCents: 1, index: 0 }) },
  ];
  for (const body of bad) assert.equal(replayIntradaySettlement(body).ok, false, JSON.stringify(body.trades?.length));
  const held = replayIntradaySettlement({ prevCloseCents: 1000, closeCents: 1100, trades: [] });
  assert.equal(held.ok, true);
  assert.equal(held.result.alpha, 0);
  assert.equal(returnBps(held.result.alpha), 0);
});

test("the play screen reports the tape when the day ends", () => {
  const src = read("../js/intraday.js");
  assert.match(src, /reportIntradaySettlement\(play, close\)/);
  assert.match(src, /\/api\/v1\/intraday\/sessions\/\$\{encodeURIComponent\(id\)\}\/settlement/);
  assert.match(src, /keepalive:\s*true/);
  assert.match(src, /intradaySettlementBody\(/);
  assert.equal(src.includes("leaderboard"), false);
});
