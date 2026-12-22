import { premarketMarkup } from "../../js/pvp/premarket.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PVP_INTRADAY_BAR_MS,
  PVP_INTRADAY_COUNTDOWN_MS,
  PVP_INTRADAY_RESEARCH_MS,
  PVP_INTRADAY_GRACE_MS,
  acceptableTradeBar,
  decideIntradayBotTrade,
  intradayBotNickname,
  intradayBotStyle,
  intradayBuyAllowed,
  intradayClock,
  intradayReviewCopy,
  intradayTradeButtons,
  liveIntradayMark,
  pvpPlaybackProgress,
  pvpPositionHint,
  replayIntradayPosition,
  revealedIntradayBars,
  stepVisualProgress,
} from "../../shared/pvpIntraday.js";
import { decideCompletedWinner } from "../../shared/pvpMetrics.js";
import { technicalReview, exposureSegments } from "../../js/pvp/intraday-review.js";
import { intradayResultMarkup } from "../../js/pvp/intraday-result.js";
import { INTRADAY_BAR_COUNT } from "../../shared/intraday.js";
import { PVP_CHART_LAYOUT, buildIntradayOption, intradayFrameGeometry, intradaySeriesPatch } from "../../js/intraday-chart.js";

const root = new URL("../../", import.meta.url);

test("clock accepts the current minute and a short grace, never the future", () => {
  const start = 1_000_000;
  assert.equal(intradayClock(start - 1, start).phase, "countdown");
  assert.equal(acceptableTradeBar(0, start - 1, start).reason, "early");
  const atBar10 = start + 10 * PVP_INTRADAY_BAR_MS + 40;
  assert.equal(intradayClock(atBar10, start).index, 10);
  assert.deepEqual(acceptableTradeBar(10, atBar10, start), { ok: true, index: 10 });
  assert.equal(acceptableTradeBar(11, atBar10, start).reason, "future");
  const late = start + 10 * PVP_INTRADAY_BAR_MS + PVP_INTRADAY_GRACE_MS + 40;
  const lateClock = intradayClock(late, start);
  assert.equal(acceptableTradeBar(lateClock.index, late, start).ok, true);
  assert.equal(acceptableTradeBar(0, late, start).reason, "late");
  assert.equal(PVP_INTRADAY_COUNTDOWN_MS, 3000);
  assert.equal(PVP_INTRADAY_RESEARCH_MS, 10000);
  assert.equal(intradayClock(start - 3001, start).phase, "research");
  assert.equal(intradayClock(start - 3000, start).phase, "countdown");
  assert.equal(acceptableTradeBar(0, start - 8000, start).reason, "early");
  assert.equal(PVP_INTRADAY_BAR_MS * INTRADAY_BAR_COUNT, 120_000);
});

function playBot(style, closes) {
  let shares = 1;
  let cash = closes[0];
  let last = -999;
  let entry = null;
  let count = 0;
  for (let i = 0; i < closes.length; i += 1) {
    const side = decideIntradayBotTrade({
      style,
      closes,
      index: i,
      shares,
      cashCents: cash,
      priceCents: closes[i],
      lastTradeIndex: last,
      entryCents: entry,
      tradeCount: count,
    });
    if (side === "buy" && shares < 2) {
      shares += 1;
      cash -= closes[i];
      last = i;
      entry = closes[i];
      count += 1;
    } else if (side === "sell" && shares > 0) {
      shares -= 1;
      cash += closes[i];
      last = i;
      if (shares === 0) entry = null;
      count += 1;
    }
  }
  return count;
}

test("bots: mean-revert sells strength, swing buys a turn, chase cuts a loss", () => {
  assert.equal(intradayBotNickname("__pvp_bot_1"), "杭州小韭菜");
  assert.equal(intradayBotStyle("__pvp_bot_1"), "mean-revert");
  assert.equal(intradayBotStyle("__pvp_bot_2"), "swing");
  assert.equal(intradayBotStyle("__pvp_bot_3"), "chase");
  const flat = Array.from({ length: 48 }, () => 10000);
  flat[40] = 10400;
  assert.equal(decideIntradayBotTrade({
    style: "mean-revert",
    closes: flat,
    index: 40,
    shares: 1,
    cashCents: 10000,
    priceCents: 10400,
    lastTradeIndex: -999,
  }), "sell");
  const dip = Array.from({ length: 48 }, () => 10000);
  dip[40] = 9900;
  assert.equal(decideIntradayBotTrade({
    style: "mean-revert",
    closes: dip,
    index: 40,
    shares: 1,
    cashCents: 100,
    priceCents: 9900,
    lastTradeIndex: -999,
  }), "buy");
  assert.equal(decideIntradayBotTrade({
    style: "mean-revert",
    closes: dip,
    index: 40,
    shares: 0,
    cashCents: -400,
    priceCents: 9900,
    lastTradeIndex: -999,
  }), "buy");
  const swing = Array.from({ length: 32 }, () => 10000);
  swing[22] = 10000;
  swing[23] = 9940;
  swing[24] = 9900;
  swing[25] = 9880;
  swing[26] = 9860;
  swing[27] = 9850;
  swing[28] = 9840;
  swing[29] = 10200;
  assert.equal(decideIntradayBotTrade({
    style: "swing",
    closes: swing,
    index: 29,
    shares: 1,
    cashCents: 20000,
    priceCents: swing[29],
    lastTradeIndex: -999,
  }), "buy");
  assert.equal(decideIntradayBotTrade({
    style: "swing",
    closes: swing,
    index: 29,
    shares: 1,
    cashCents: 50,
    priceCents: swing[29],
    lastTradeIndex: -999,
  }), "buy");
  const chase = Array.from({ length: 40 }, () => 10000);
  assert.equal(decideIntradayBotTrade({
    style: "chase",
    closes: chase,
    index: 30,
    shares: 2,
    cashCents: 0,
    priceCents: 10000,
    lastTradeIndex: 10,
    entryCents: 10600,
  }), "sell");
  const wavy = Array.from({ length: 238 }, (_, i) => Math.round(10000 + Math.sin(i / 22) * 220 + Math.sin(i / 7) * 40));
  for (const style of ["mean-revert", "swing", "chase"]) {
    const n = playBot(style, wavy);
    assert.ok(n <= 6, `${style} traded ${n}`);
  }
  assert.ok(playBot("mean-revert", wavy) >= 2);
});

test("same 做T return, smaller drawdown wins; a full tie is a draw", () => {
  const bars = Array.from({ length: 238 }, () => [1000, 100]);
  bars[1] = [1100, 100];
  bars[2] = [700, 100];
  bars[3] = [800, 100];
  bars[4] = [1000, 100];
  const a = replayIntradayPosition(1000, bars, [
    { side: "sell", index: 1, seq: 1 },
    { side: "buy", index: 3, seq: 2 },
  ]);
  const b = replayIntradayPosition(1000, bars, [
    { side: "buy", index: 2, seq: 1 },
    { side: "sell", index: 4, seq: 2 },
  ]);
  assert.equal(a.returnPpm, b.returnPpm);
  assert.ok(a.mddPpm < b.mddPpm);
  assert.equal(decideCompletedWinner(
    { userId: 1, returnPpm: a.returnPpm, mddPpm: a.mddPpm },
    { userId: 2, returnPpm: b.returnPpm, mddPpm: b.mddPpm },
  ), 1);
  const hold = replayIntradayPosition(1000, bars, []);
  assert.equal(decideCompletedWinner(
    { userId: 1, returnPpm: hold.returnPpm, mddPpm: hold.mddPpm },
    { userId: 2, returnPpm: hold.returnPpm, mddPpm: hold.mddPpm },
  ), null);
});

test("settlement markup follows the approved sections", () => {
  const view = {
    mode: "intraday",
    status: "settled",
    economy: { entryCost: 20, winReward: 35 },
    terminal: { type: "completed", reason: "completed_return" },
    me: {
      nickname: "Bill",
      outcome: "win",
      coinDelta: 15,
      ratingDelta: 16,
      ratingBefore: 1070,
      ratingAfter: 1086,
      ratingTitle: "散户二段",
      trades: [{ side: "sell", index: 1, priceCents: 1234 }],
    },
    opponent: {
      nickname: "杭州小韭菜",
      outcome: "loss",
      coinDelta: -20,
      trades: [{ side: "buy", index: 2, priceCents: 1210 }],
    },
    compare: {
      holdReturn: 0.004,
      me: { tReturn: 0.0086, alpha: 0.0046, mdd: 0.0021, buyCount: 1, sellCount: 1 },
      opponent: { tReturn: 0.0049, alpha: 0.0009, mdd: 0.0075, buyCount: 2, sellCount: 2 },
    },
    identity: { stockName: "平安银行", stockCode: "000001", tradeDate: "2026-12-08" },
    review: { trend: "冲高回落", verdict: "你更高，所以你赢了。", theory: "理论上最好先卖再买。" },
    theory: { kind: "sell-buy", sell: 1, buy: 4 },
    market: { prevCloseCents: 1200, bars: [[1210, 10], [1234, 12], [1210, 9]] },
  };
  const html = intradayResultMarkup(view);
  const chartAt = html.indexOf("pvp-id-result-chart");
  const reviewAt = html.indexOf('data-review="box"');
  const suggestAt = html.indexOf('data-review="suggest"');
  const compareAt = html.indexOf("关键数据对比");
  assert.ok(chartAt > 0 && reviewAt > chartAt && suggestAt > reviewAt && compareAt > suggestAt);
  assert.match(html, /data-review="unlock"/);
  assert.match(html, /data-review="slider"/);
  assert.match(html, /看最优/);
  assert.match(html, /解锁复盘/);
  assert.equal(html.includes("仅供本局复盘"), false);
  assert.equal(html.includes("不改变结算与榜单"), false);
  assert.equal(html.includes("韭币"), false);
  for (const bit of [
    "双方买卖点",
    "我方",
    "对手",
    "昨收",
    "均价",
    "理论最佳",
    "关键数据对比",
    "相对一直拿着",
    "最大回撤",
    "买入 / 卖出次数",
    "一直拿着（参照）",
    "分时技术复盘",
    "平安银行",
    "000001",
    "2026-12-08",
    "VWAP",
    "交易贡献",
    "pvp-explain",
  ]) {
    assert.match(html, new RegExp(bit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.doesNotMatch(html, /你更高|<b>走势|<b>胜负|理论上最好/);
  assert.equal(html.includes("高亮的是这一项更好"), false);
  assert.equal(html.includes("<th>成交价</th>"), false);
  assert.equal(html.includes("pvp-id-trades"), false);
  assert.equal(html.includes("pvp-id-headline"), false);
  assert.equal(html.includes("送给对手"), false);
  const resultJs = readFileSync(new URL("js/pvp/result.js", root), "utf8");
  assert.match(resultJs, /showSettle\(view, celebrate\)/);
  assert.match(resultJs, /wireGifts\(view\)/);
  assert.match(resultJs, /paintIntradayExtra\(view\)/);
  const live = buildIntradayOption({
    bars: Array.from({ length: 10 }, (_, i) => [1000 + i, 20]),
    axisCount: INTRADAY_BAR_COUNT,
    progress: 8.2,
    zeroBaseline: true,
    prevCloseCents: 1000,
    colors: { up: "#e05252", down: "#3db86a", ink: "#111", mute: "#888", line: "#ddd", paper: "#fff", series: "#2f6f9f" },
  });
  assert.equal(live.yAxis[0].splitLine.show, false);
  assert.deepEqual(live.series[0].markLine.data.map(m => [m.yAxis, m.label.formatter]), [[10, "0.00%"]]);
  assert.equal(live.series.at(-1).data.length, 1);
  assert.equal(live.xAxis[0].max, INTRADAY_BAR_COUNT - 1);
  assert.equal(live.xAxis[1].data.length, INTRADAY_BAR_COUNT);
  assert.equal(live.xAxis[1].data[0], "09:31");
  assert.equal(live.xAxis[1].data.at(-1), "15:00");
  assert.ok(Math.max(...live.series[0].data.map((p) => p[0])) < 20);
  const copy = intradayReviewCopy({
    name: "平安银行",
    code: "000001",
    date: "2026-12-08",
    bars: view.market.bars,
    prevCloseCents: 1200,
    meTrades: view.me.trades,
    outcome: "win",
    reason: "completed_return",
    meReturn: 0.0086,
    oppReturn: 0.0049,
  });
  assert.match(copy.trend, /平安银行/);
  assert.match(copy.verdict, /你赢了/);
  assert.match(copy.theory, /理论上/);
});

test("lobby markup has the mode switcher above 分享对战", () => {
  const html = readFileSync(new URL("index.html", root), "utf8");
  const member = html.split('id="pvpLobbyMember"')[1].split('id="pvpShareBtn"')[0];
  assert.match(member, /选择对战模式/);
  assert.match(member, /日 K 对战/);
  assert.match(member, /分时对战/);
  assert.match(member, /id="pvpInviteOpen"/);
  assert.match(member, /id="pvpModeDaily"/);
  assert.match(member, /id="pvpModeIntraday"/);
  assert.match(member, /120 秒 · 实时做 T/);
  assert.ok(member.indexOf("pvpStatsOpen") < member.indexOf("pvpModeDaily"));
  assert.ok(member.indexOf("pvpInviteOpen") < member.indexOf("pvpLobbyCount"));
  assert.ok(member.indexOf("duelSheet") < member.indexOf("pvpShareCopyBtn"));
  assert.match(member, /data-cosmetic-entry data-cosmetic-open/);
  assert.ok(member.indexOf("选择对战模式") < member.indexOf("pvpShareRow") || !member.includes("pvpShareRow"));
  assert.match(html, /id="pvpIntradayPanel"/);
  assert.match(html, /id="pvpIdOppReturn"/);
  assert.match(html, /id="pvpIdChart"/);
  assert.match(html, /id="pvpIdBuy"/);
  assert.match(html, /id="pvpIdSell"/);
  assert.match(html, /id="pvpIntradayResult"/);
  assert.match(html, /返回大厅/);
  const lobby = readFileSync(new URL("js/pvp/lobby.js", root), "utf8");
  assert.match(lobby, /selectedMode = mode === "intraday" \? "intraday" : "daily"/);
  assert.match(lobby, /mode: selectedMode/);
  const room = readFileSync(new URL("js/pvp/room.js", root), "utf8");
  assert.doesNotMatch(room, /pagehide/);
  assert.match(room, /intraday\.live/);
});

test("0 or 1 share can buy even when the print is above cash", () => {
  assert.deepEqual(
    intradayTradeButtons({ status: "playing", phase: "play", shares: 1 }),
    { buy: true, sell: true },
  );
  assert.deepEqual(
    intradayTradeButtons({ status: "playing", phase: "play", shares: 0 }),
    { buy: true, sell: false },
  );
  assert.deepEqual(
    intradayTradeButtons({ status: "playing", phase: "play", shares: 2 }),
    { buy: false, sell: true },
  );
  assert.deepEqual(
    intradayTradeButtons({ status: "playing", phase: "countdown", shares: 0 }),
    { buy: false, sell: false },
  );
  assert.equal(intradayBuyAllowed(1), true);
  assert.match(pvpPositionHint(0), /当前空仓 · 可再买 1 份/);
  assert.match(pvpPositionHint(1), /可再买 1 份/);
  const prev = 1000;
  const bars = [[1500, 1], [200, 1], [100, 1], [1800, 1]];
  const open = liveIntradayMark(prev, bars, [], 0);
  assert.equal(open.shares, 1);
  assert.ok(open.cashCents < open.priceCents);
  assert.equal(open.canBuy, true);
  const bought = replayIntradayPosition(prev, bars, [{ side: "buy", index: 0, seq: 1 }]);
  assert.equal(bought.pos.shares, 2);
  assert.equal(bought.pos.cashCents, -500);
  assert.equal(bought.start, 2000);
  assert.equal(bought.end, -500 + 2 * 1800);
  const flat = liveIntradayMark(prev, bars, [
    { side: "buy", index: 0, seq: 1 },
    { side: "sell", index: 1, seq: 2 },
    { side: "sell", index: 2, seq: 3 },
  ], 3);
  assert.equal(flat.shares, 0);
  assert.ok(flat.cashCents < flat.priceCents);
  assert.equal(flat.canBuy, true);
  assert.equal(flat.canSell, false);
});

test("playback stays inside revealed bars and eases instead of jumping", () => {
  const all = Array.from({ length: INTRADAY_BAR_COUNT }, (_, i) => [3000 + i, 1]);
  const start = 1_000_000;
  const now = start + 10 * PVP_INTRADAY_BAR_MS + 40;
  const shown = revealedIntradayBars(all, now, start);
  assert.equal(shown.length, 11);
  assert.equal(shown.at(-1)[0], 3010);
  assert.equal(JSON.stringify(shown).includes(String(all[11][0])), false);
  const progress = pvpPlaybackProgress(10 * PVP_INTRADAY_BAR_MS + 180, shown.length);
  assert.ok(progress > 10 && progress < 11);
  const waiting = pvpPlaybackProgress(40 * PVP_INTRADAY_BAR_MS, 11);
  assert.ok(waiting < 11);
  assert.equal(intradayFrameGeometry(shown, 3000, waiting).settled, false);
  let visual = 0;
  for (let i = 0; i < 6; i += 1) visual = stepVisualProgress(visual, 2.4, 32);
  assert.ok(visual > 0.5 && visual < 2.4);
  const back = stepVisualProgress(8, 3.2, 32);
  assert.ok(back < 8 && back >= 3.2);
  const burst = stepVisualProgress(0, 6, 32);
  assert.ok(burst < 6 && burst > 4);
  const option = buildIntradayOption({
    bars: shown,
    axisCount: INTRADAY_BAR_COUNT,
    progress,
    prevCloseCents: 3000,
    colors: { up: "#e05252", down: "#3db86a", ink: "#111", mute: "#888", line: "#ddd", paper: "#fff", series: "#2f6f9f" },
    ...PVP_CHART_LAYOUT,
  });
  assert.equal(option.grid[1].top, PVP_CHART_LAYOUT.volumeTop);
  assert.equal(option.grid[0].bottom, PVP_CHART_LAYOUT.priceBottom);
  const patch = intradaySeriesPatch(option);
  assert.equal(patch.animation, false);
  assert.equal(patch.xAxis, undefined);
  assert.ok(Math.max(...option.series[0].data.map((p) => p[0])) < shown.length);
  const roomJs = readFileSync(new URL("js/pvp/intraday-room.js", root), "utf8");
  assert.match(roomJs, /requestAnimationFrame/);
  assert.match(roomJs, /intradaySeriesPatch/);
  assert.match(roomJs, /intradayTradeButtons/);
  assert.doesNotMatch(roomJs, /setOption\(\s*[^,]+,\s*true\s*\)/);
  const css = readFileSync(new URL("css/pvp.css", root), "utf8");
  assert.match(css, /#pvpRoomScreen\.pvp-room-intraday\.active\s*\{[^}]*display:\s*flex\s*!important/);
  assert.match(css, /#pvpRoomScreen\.pvp-room-intraday\.active[\s\S]*height:\s*100dvh/);
  assert.match(css, /#pvpRoomScreen\.pvp-room-intraday \.pvp-id-chart[\s\S]*flex:\s*1 1 0/);
});

test("interval attribution reconciles with both portfolios including same-minute fills", () => {
  const bars = [[1000, 10], [1040, 10], [1060, 20], [1010, 5], [1020, 50]];
  const me = replayIntradayPosition(1000, bars, [
    { index: 0, side: "buy" }, { index: 1, side: "sell" }, { index: 1, side: "buy" },
  ]);
  const opponent = replayIntradayPosition(1000, bars, [{ index: 2, side: "sell" }]);
  const parts = exposureSegments(bars, 1000, me.trades, opponent.trades);
  assert.deepEqual(parts.map(p => p.pp), [3, -4]);
  assert.ok(Math.abs(parts.reduce((s,p) => s + p.pp, 0) - 100 * (me.tReturn - opponent.tReturn)) < 1e-9);
  const rows = technicalReview({ market: {bars, prevCloseCents: 1000}, me, opponent });
  assert.equal(rows[0][0], "失分时段");
  assert.match(rows[0][1], /09:33–09:35.*减少 4.00 个百分点/);
  assert.match(rows[1][1], /对手减仓.*10.40 元.*2.00 倍/);
  assert.match(rows[2][1], /净贡献 \+1.00%/);
});

test("flat, empty and forfeited matches do not invent signals", () => {
  const market = { prevCloseCents: 1000, bars: [[1000,0], [1000,0]] };
  assert.deepEqual(technicalReview({}), []);
  const text = technicalReview({ market }).flat().join(" ");
  assert.match(text, /持仓相同/);
  assert.doesNotMatch(text, /VWAP|NaN|Infinity/);
  assert.equal(technicalReview({market, terminal: {reason: "forfeit"}}).length, 1);
  assert.match(technicalReview({market, terminal: {reason: "completed_drawdown"}}).flat().join(" "), /回撤决胜/);
});

test("invite requests coalesce for one mode and stale responses cannot overwrite a new mode", async (t) => {
  const { getInvitePayload, setInviteMode, forgetInvitePayload } = await import("../../js/pvp/invite-share.js");
  const requests = [];
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  t.after(() => {
    if (oldLocation) Object.defineProperty(globalThis, "location", oldLocation);
    else delete globalThis.location;
    setInviteMode("daily");
    forgetInvitePayload();
  });
  globalThis.location = { origin: "https://example.org" };
  t.mock.method(globalThis, "fetch", (_url, opts) => new Promise(resolve => {
    requests.push({ mode: JSON.parse(opts.body).mode, finish: code => resolve(Response.json({ data: { code } })) });
  }));
  setInviteMode("intraday");
  const old = getInvitePayload();
  const duplicate = getInvitePayload();
  setInviteMode("daily");
  const daily = getInvitePayload();
  assert.deepEqual(requests.map(r => r.mode), ["intraday", "daily"]);
  requests[1].finish("abc23456");
  assert.equal((await daily).code, "abc23456");
  requests[0].finish("bcd34567");
  await Promise.all([old, duplicate].map(p => assert.rejects(p, /邀请已切换/)));
  assert.equal((await getInvitePayload()).code, "abc23456");
  assert.equal(requests.length, 2);
});

test("pre-open chart contains only the previous close and full time axis", () => {
  const option = buildIntradayOption({
    bars: [], axisCount: INTRADAY_BAR_COUNT, prevCloseCents: 1234,
    progress: 0, showNow: true, zeroBaseline: true,
    colors: { series: "#315a70", up: "red", down: "green", mute: "gray" },
  });
  assert.equal(option.xAxis[1].data.length, INTRADAY_BAR_COUNT);
  assert.ok(option.series.every(series => !series.data.length));
  const [baseline] = option.series[0].markLine.data;
  assert.equal(baseline.yAxis, 12.34);
  assert.equal(baseline.label.formatter, "昨收 12.34 · 0.00%");
});

test("two minutes of playback plus the existing late-tap window", () => {
  const start = 5000;
  assert.equal(intradayClock(4999, start).phase, "countdown");
  assert.equal(intradayClock(5000, start).index, 0);
  assert.equal(intradayClock(start + 119999, start).index, INTRADAY_BAR_COUNT - 1);
  assert.equal(intradayClock(start + 120000 + PVP_INTRADAY_GRACE_MS, start).phase, "closed");
  assert.equal(acceptableTradeBar(10, start + 2510, start, 250).ok, true);
});

test("premarket shows thirty true candles, prior minutes and daily comparisons", () => {
  const daily = Array.from({length:30}, () => [990,1000,1010,980,200]);
  daily[29] = [1020,1050,1070,980,250];
  const html = premarketMarkup({ daily, minutes: Array(238).fill(1050) });
  assert.equal((html.match(/<rect /g) || []).length, 30);
  assert.match(html, /[+]5.00%/);
  assert.match(html, /9.00%/);
  assert.match(html, /[+]25.00%/);
  assert.equal(premarketMarkup({ daily, minutes: [] }), "");
});
