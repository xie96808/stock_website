/**
 * 韭币局（分时）— pure rules (no DOM, no clock).
 *
 * 一份 = 同一只股票的 1 股。开局持有 1 份，现金等于前一交易日收盘价（正好再买一份的定额）。
 * 买卖各一整份，成交价是当时这一分钟的收盘价。当天买入的一份当天可以卖（T+0）。
 * 最多同时两份。现金不够按当前价买一整份时，这一笔买不了。
 *
 * 收益都用开局总资产（2 × 昨收）做分母：
 *   做 T：收盘时现金 + 剩余股数 × 15:00 收盘，相对开局总资产。
 *   不做 T：现金不动，底仓拿到收盘，同一分母。
 *   相对一直拿着：两者之差。正数表示做 T 比死拿多赚。
 *
 * 韭币盈亏用做 T 收益率（不是相对死拿的差）走 shared/stake.js 的 stakeSettlement。
 */

import { stakeSettlement } from "./stake.js";

export const INTRADAY_BAR_COUNT = 238;
/** 8 one-minute bars per second → 238 bars in 29.75s. Was 4 bars/s. */
export const INTRADAY_BARS_PER_SECOND = 8;
export const INTRADAY_BAR_MS = 1000 / INTRADAY_BARS_PER_SECOND;
export const INTRADAY_MAX_SHARES = 2;
/**
 * 日 K 的 S/A/B/C 收益门槛是按约 30 个交易日定的（S 要到约 +12%）。
 * 分时只有 1 个交易日，门槛按 1/30 缩放，不把 30 日的百分比直接套到一天上。
 */
export const INTRADAY_GRADE_SCALE = 30;

export const TRADE_REJECT = Object.freeze({
  full: "最多同时持有两份",
  cash: "现金不够按现在的价格再买一整份",
  empty: "现在没有仓位可卖",
});

/** 09:31–11:30, 13:01–14:57, 15:00. No 09:30 / 13:00 / 14:58 / 14:59. */
export function intradayTimes() {
  const out = [];
  const push = (mins) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    out.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
  };
  for (let t = 9 * 60 + 31; t <= 11 * 60 + 30; t += 1) push(t);
  for (let t = 13 * 60 + 1; t <= 14 * 60 + 57; t += 1) push(t);
  push(15 * 60);
  return out;
}

export const INTRADAY_TIMES = Object.freeze(intradayTimes());

/** Axis labels. First bar is 09:31 — there is no 09:30 print. */
export const INTRADAY_AXIS_LABELS = Object.freeze({
  0: "09:31",
  59: "10:30",
  119: "11:30/13:00",
  179: "14:00",
  237: "15:00",
});

export function barIndexAt(elapsedMs, barCount = INTRADAY_BAR_COUNT, barMs = INTRADAY_BAR_MS) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  return Math.min(barCount - 1, Math.floor(elapsedMs / barMs));
}

/** True once every bar has been on screen for a full tick (238 × 125ms). */
export function playShouldSettle(elapsedMs, barCount = INTRADAY_BAR_COUNT, barMs = INTRADAY_BAR_MS) {
  return elapsedMs >= barCount * barMs;
}

/**
 * Continuous playback position. `index` is the minute whose close is the fill
 * (the vertex the line is drawing toward). `progress` is fractional bars.
 */
export function playbackFrame(elapsedMs, barCount = INTRADAY_BAR_COUNT, barMs = INTRADAY_BAR_MS) {
  const safe = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const settled = playShouldSettle(safe, barCount, barMs);
  const progress = settled ? barCount : safe / barMs;
  const index = settled ? barCount - 1 : Math.min(barCount - 1, Math.floor(progress));
  return { progress, index, settled };
}

export function createPosition(prevCloseCents) {
  if (!Number.isInteger(prevCloseCents) || prevCloseCents <= 0) {
    throw new Error("昨收无效");
  }
  return {
    prevCloseCents,
    shares: 1,
    cashCents: prevCloseCents,
    trades: [],
  };
}

export function barCloseCents(bars, index) {
  const row = bars[index];
  if (!row) return null;
  const cents = Array.isArray(row) ? row[0] : row.closeCents;
  return Number.isInteger(cents) ? cents : null;
}

export function startAssetsCents(pos) {
  return pos.prevCloseCents * 2;
}

export function equityCents(pos, priceCents) {
  return pos.cashCents + pos.shares * priceCents;
}

/**
 * @returns {{ ok: true, pos: object } | { ok: false, reason: "full"|"cash"|"empty" }}
 * `allowDebt` is the 分时对战 rule: a buy is legal whenever shares < 2, even if
 * cash goes a little negative. Single-player leaves it off, so a higher price
 * than the cash on hand still cannot buy.
 */
export function applyTrade(pos, { side, priceCents, index, allowDebt = false }) {
  if (!Number.isInteger(priceCents) || priceCents <= 0) {
    return { ok: false, reason: side === "sell" ? "empty" : "cash" };
  }
  if (side === "buy") {
    if (pos.shares >= INTRADAY_MAX_SHARES) return { ok: false, reason: "full" };
    if (!allowDebt && pos.cashCents < priceCents) return { ok: false, reason: "cash" };
    return {
      ok: true,
      pos: {
        ...pos,
        shares: pos.shares + 1,
        cashCents: pos.cashCents - priceCents,
        trades: pos.trades.concat([{ side: "buy", priceCents, index }]),
      },
    };
  }
  if (side === "sell") {
    if (pos.shares <= 0) return { ok: false, reason: "empty" };
    return {
      ok: true,
      pos: {
        ...pos,
        shares: pos.shares - 1,
        cashCents: pos.cashCents + priceCents,
        trades: pos.trades.concat([{ side: "sell", priceCents, index }]),
      },
    };
  }
  return { ok: false, reason: "empty" };
}

export function positionHint(pos, priceCents) {
  const holdBit = pos.shares <= 0 ? "当前空仓" : `持仓 ${pos.shares} 份`;
  let cashBit = "现金不够再买";
  if (pos.shares >= INTRADAY_MAX_SHARES) cashBit = "已满两份";
  else if (Number.isInteger(priceCents) && pos.cashCents >= priceCents) cashBit = "现金可再买 1 份";
  return `每次一整份 · ${holdBit} · ${cashBit}`;
}

export function settleIntraday(pos, closeCents) {
  const start = startAssetsCents(pos);
  const end = equityCents(pos, closeCents);
  const holdEnd = pos.prevCloseCents + closeCents;
  const tReturn = (end - start) / start;
  const holdReturn = (holdEnd - start) / start;
  return {
    start,
    end,
    holdEnd,
    closeCents,
    tReturn,
    holdReturn,
    alpha: tReturn - holdReturn,
  };
}

export function formatReturnPct(ratio) {
  if (!Number.isFinite(ratio)) return "--";
  const rounded = Math.round(ratio * 10000) / 100;
  const n = Object.is(rounded, -0) ? 0 : rounded;
  const body = (n < 0 ? n : Math.abs(n)).toFixed(2);
  if (n < 0) return `${body}%`;
  return `+${body}%`;
}

export function returnTone(ratio) {
  if (!Number.isFinite(ratio)) return "neutral";
  const rounded = Math.round(ratio * 10000) / 100;
  if (rounded > 0) return "positive";
  if (rounded < 0) return "negative";
  return "neutral";
}

export function sessionsFromIndex(index) {
  const names = (index && index.names) || {};
  const pool = (index && index.pool) || [];
  const out = [];
  for (const row of pool) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const [code, date, prevCloseCents] = row;
    if (!code || !date || !Number.isInteger(prevCloseCents) || prevCloseCents <= 0) continue;
    out.push({
      code: String(code),
      date: String(date),
      prevCloseCents,
      name: names[code] || String(code),
    });
  }
  return out;
}

/**
 * 先在有完整分钟线的交易日里均匀抽一天，再在当天完整的股票里均匀抽一只。
 * @param {{ dates?: string[], pool?: unknown[], names?: object }} index
 * @param {() => number} [rng]
 */
export function pickIntradaySession(index, rng = Math.random) {
  const sessions = sessionsFromIndex(index);
  if (!sessions.length) return null;
  const listed = Array.isArray(index && index.dates) ? index.dates.map(String) : [];
  const usable = (listed.length ? listed : [...new Set(sessions.map((s) => s.date))])
    .filter((d) => sessions.some((s) => s.date === d));
  if (!usable.length) return null;
  const date = usable[Math.floor(rng() * usable.length)];
  const same = sessions.filter((s) => s.date === date);
  return same[Math.floor(rng() * same.length)] || null;
}

export function centsToYuan(cents) {
  if (!Number.isInteger(cents)) return "--";
  return (cents / 100).toFixed(2);
}

/** Parts-per-million for stakeSettlement. The ratio is the settled 做 T return, not alpha. */
export function intradayReturnPpm(tReturn) {
  if (!Number.isFinite(tReturn)) return 0;
  return Math.round(tReturn * 1_000_000);
}

/** Same coins the server pays: stakeSettlement(stake, round(tReturn × 1e6)). */
export function intradayCoinSettlement(stake, tReturn) {
  return stakeSettlement(stake, intradayReturnPpm(tReturn));
}

/**
 * Letter grade for one intraday session. Return floors are the daily-K floors
 * divided by INTRADAY_GRADE_SCALE (30). There is no 买卖评分 on this mode, so
 * the return floor is the whole grade — the daily score tie-break is not copied.
 * @param {number} tReturn settled 做 T return as a ratio (0.004 = +0.40%)
 */
export function calcIntradayGrade(tReturn) {
  const ret = Number(tReturn);
  const s = 0.12 / INTRADAY_GRADE_SCALE;
  const a = 0.05 / INTRADAY_GRADE_SCALE;
  const b = 0.01 / INTRADAY_GRADE_SCALE;
  const c = -0.05 / INTRADAY_GRADE_SCALE;
  if (Number.isFinite(ret) && ret >= s) {
    return {
      letter: "S",
      title: "交易之神",
      cls: "grade-S",
      verdict: "完美操作，这一天的买卖几乎踩在点子上。",
    };
  }
  if (Number.isFinite(ret) && ret >= a) {
    return {
      letter: "A",
      title: "技术流玩家",
      cls: "grade-A",
      verdict: "买卖时机较准，这一天的做 T 拿到了扎实的正收益。",
    };
  }
  if (Number.isFinite(ret) && ret >= b) {
    return {
      letter: "B",
      title: "稳健操盘手",
      cls: "grade-B",
      verdict: "整体还稳，有一点赚头。进出场可以再打磨。",
    };
  }
  if (Number.isFinite(ret) && ret >= c) {
    return {
      letter: "C",
      title: "韭菜培育中",
      cls: "grade-C",
      verdict: "这一天几乎打平或小幅回撤。复盘卖点比纠结这一局更重要。",
    };
  }
  return {
    letter: "D",
    title: "慈善韭菜",
    cls: "grade-D",
    verdict: "亏损偏大。别担心，这只是模拟，现实里要三思。",
  };
}

/**
 * One plain-language sell suggestion.
 * Looks at a single best round trip under the mode rules (1 lot to start, cash for
 * one more lot, max two lots, T+0, fill = that minute's close). A longer chain of
 * trades can be worth more; this stays with the one sell that is easiest to check.
 * @param {{ bars: number[][], prevCloseCents: number, trades?: {side: string, index: number, priceCents?: number}[], times?: string[] }} input
 */
export function intradaySellAdvice(input) {
  const bars = input.bars || [];
  const prev = input.prevCloseCents;
  const times = input.times || INTRADAY_TIMES;
  const trades = Array.isArray(input.trades) ? input.trades : [];
  const prices = bars.map((row) => (Array.isArray(row) ? row[0] : row));
  const allowDebt = input.allowDebt === true;
  const plan = bestSingleRoundTrip(prices, prev, allowDebt);
  const yuan = (cents) => (Number.isInteger(cents) ? (cents / 100).toFixed(2) : "--");
  const at = (index) => times[index] || `第 ${index + 1} 分钟`;
  let theory;
  if (plan.kind === "hold") {
    theory = allowDebt
      ? "理论上这一天拿着底仓就好。开局 1 份，最多两份，现价高于手头现金时仍可以再买一份，当天买的当天能卖，成交价是那一分钟的收盘。按这些规则把当天每分钟走一遍，买进或卖出都没有比拿到收盘更好。"
      : "理论上这一天拿着底仓就好。开局 1 份，现金正好够再买 1 份，最多两份，当天买的当天能卖，成交价是那一分钟的收盘。按这些规则把当天每分钟走一遍，买进或卖出都没有比拿到收盘更好。";
  } else if (plan.kind === "sell-buy") {
    theory = allowDebt
      ? `理论上最好在 ${at(plan.sell)} 卖掉手里的一份（收盘 ${yuan(prices[plan.sell])}），再在 ${at(plan.buy)} 买回（收盘 ${yuan(prices[plan.buy])}）。开局就有 1 份可以卖，这两分钟的收盘差是当天最大的。`
      : `理论上最好在 ${at(plan.sell)} 卖掉手里的一份（收盘 ${yuan(prices[plan.sell])}），再在 ${at(plan.buy)} 买回（收盘 ${yuan(prices[plan.buy])}）。开局就有 1 份可以卖，卖出后的现金够按更低的那一分钟收盘买回一整份，这两分钟的收盘差是当天最大的。`;
  } else {
    theory = allowDebt
      ? `理论上最好先在 ${at(plan.buy)} 再买一份（收盘 ${yuan(prices[plan.buy])}），再在 ${at(plan.sell)} 卖掉多出来的一份（收盘 ${yuan(prices[plan.sell])}）。当天买的当天就能卖，先买后卖的差价比先卖后买更大。`
      : `理论上最好先在 ${at(plan.buy)} 再买一份（收盘 ${yuan(prices[plan.buy])}，不高于昨收，现金够），再在 ${at(plan.sell)} 卖掉多出来的一份（收盘 ${yuan(prices[plan.sell])}）。当天买的当天就能卖，先买后卖的差价比先卖后买更大。`;
  }
  return { text: `${theory}${compareWithPlayer(trades, plan, prices, at, yuan)}`, plan };
}

/** Best one-lot round trip for the day. Same plan `intradaySellAdvice` uses. */
export function intradayBestRoundTrip(bars, prevCloseCents, allowDebt = false) {
  const prices = (bars || []).map((row) => (Array.isArray(row) ? row[0] : row));
  return bestSingleRoundTrip(prices, prevCloseCents, allowDebt);
}

function bestSingleRoundTrip(prices, prev, allowDebt = false) {
  const hold = { kind: "hold", extra: 0, sell: -1, buy: -1 };
  if (!Array.isArray(prices) || prices.length < 2 || !Number.isInteger(prev)) return hold;
  let best = hold;
  let runMin = prices[prices.length - 1];
  let runMinAt = prices.length - 1;
  for (let i = prices.length - 2; i >= 0; i -= 1) {
    const sell = prices[i];
    const buy = runMin;
    if (Number.isInteger(sell) && Number.isInteger(buy) && (allowDebt || buy <= prev + sell)) {
      const extra = sell - buy;
      if (extra > best.extra) best = { kind: "sell-buy", extra, sell: i, buy: runMinAt };
    }
    if (Number.isInteger(prices[i]) && prices[i] < runMin) {
      runMin = prices[i];
      runMinAt = i;
    }
  }
  let runMax = prices[prices.length - 1];
  let runMaxAt = prices.length - 1;
  for (let i = prices.length - 2; i >= 0; i -= 1) {
    const buy = prices[i];
    if (Number.isInteger(buy) && (allowDebt || buy <= prev) && Number.isInteger(runMax)) {
      const extra = runMax - buy;
      if (extra > best.extra) best = { kind: "buy-sell", extra, buy: i, sell: runMaxAt };
    }
    if (Number.isInteger(prices[i]) && prices[i] > runMax) {
      runMax = prices[i];
      runMaxAt = i;
    }
  }
  return best;
}

function compareWithPlayer(trades, plan, prices, at, yuan) {
  const sells = trades.filter((t) => t && t.side === "sell" && Number.isInteger(t.index));
  const priceOf = (t) => (Number.isInteger(t.priceCents) ? t.priceCents : prices[t.index]);
  if (plan.kind === "hold") {
    if (!sells.length) return "你也没有卖，和这个判断一致。";
    const s = sells[0];
    return `你在 ${at(s.index)} 卖出，收盘 ${yuan(priceOf(s))}。按当天的分钟价，这笔并不比一直拿着更好。`;
  }
  if (!sells.length) return "你这局没有卖出。";
  const s = sells[0];
  if (s.index === plan.sell) return "你的卖出就在这一分钟。";
  return `你在 ${at(s.index)} 卖出，收盘 ${yuan(priceOf(s))}。`;
}
