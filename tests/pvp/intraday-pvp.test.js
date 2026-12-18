import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PVP_INTRADAY_BAR_MS,
  PVP_INTRADAY_COUNTDOWN_MS,
  PVP_INTRADAY_GRACE_MS,
  acceptableTradeBar,
  decideIntradayBotTrade,
  intradayBotNickname,
  intradayBotStyle,
  intradayClock,
  intradayReviewCopy,
  replayIntradayPosition,
} from "../../shared/pvpIntraday.js";
import { decideCompletedWinner } from "../../shared/pvpMetrics.js";
import { intradayResultMarkup, intradayTimelineRows } from "../../js/pvp/intraday-result.js";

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
  assert.equal(PVP_INTRADAY_BAR_MS, 250);
});

test("bots: mean-revert sells strength, swing buys a turn, chase cuts a loss", () => {
  assert.equal(intradayBotNickname("__pvp_bot_1"), "杭州小韭菜");
  assert.equal(intradayBotStyle("__pvp_bot_1"), "mean-revert");
  assert.equal(intradayBotStyle("__pvp_bot_2"), "swing");
  assert.equal(intradayBotStyle("__pvp_bot_3"), "chase");
  const flat = Array.from({ length: 12 }, () => 1000);
  flat[11] = 1030;
  assert.equal(decideIntradayBotTrade({
    style: "mean-revert",
    closes: flat,
    index: 11,
    shares: 1,
    cashCents: 1000,
    priceCents: 1030,
    lastTradeIndex: -999,
  }), "sell");
  const swing = [10, 10, 8, 8, 8, 9, 12];
  const turn = swing.length - 1;
  assert.equal(decideIntradayBotTrade({
    style: "swing",
    closes: swing,
    index: turn,
    shares: 1,
    cashCents: 5000,
    priceCents: swing[turn],
    lastTradeIndex: -999,
  }), "buy");
  assert.equal(decideIntradayBotTrade({
    style: "chase",
    closes: [100, 106, 105, 104, 103, 100],
    index: 5,
    shares: 2,
    cashCents: 0,
    priceCents: 100,
    lastTradeIndex: 0,
    entryCents: 106,
  }), "sell");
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
  for (const bit of [
    "分时对战",
    "约 60 秒",
    "你赢了",
    "做 T 收益更高",
    "Bill",
    "杭州小韭菜",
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
    "当天分时与胜负复盘",
    "平安银行",
    "000001",
    "2026-12-08",
    "走势",
    "胜负",
    "段位分 · 与日 K 对战共用",
    "举报",
  ]) {
    assert.match(html, new RegExp(bit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.equal(intradayTimelineRows(view).length, 2);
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
  assert.match(member, /pvp-mode-badge">新</);
  assert.match(member, /id="pvpModeDaily"/);
  assert.match(member, /id="pvpModeIntraday"/);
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
