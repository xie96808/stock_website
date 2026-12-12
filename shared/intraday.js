/**
 * 分时做 T — pure rules (no DOM, no clock).
 *
 * 一份 = 同一只股票的 1 股。开局持有 1 份，现金等于前一交易日收盘价（正好再买一份的定额）。
 * 买卖各一整份，成交价是当时这一分钟的收盘价。当天买入的一份当天可以卖（T+0）。
 * 最多同时两份。现金不够按当前价买一整份时，这一笔买不了。
 *
 * 收益都用开局总资产（2 × 昨收）做分母：
 *   做 T：收盘时现金 + 剩余股数 × 15:00 收盘，相对开局总资产。
 *   不做 T：现金不动，底仓拿到收盘，同一分母。
 *   相对一直拿着：两者之差。正数表示做 T 比死拿多赚。
 */

export const INTRADAY_CREATE_COST = 20;
export const INTRADAY_BAR_COUNT = 238;
export const INTRADAY_BARS_PER_SECOND = 4;
export const INTRADAY_BAR_MS = 1000 / INTRADAY_BARS_PER_SECOND;
export const INTRADAY_MAX_SHARES = 2;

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

/** True once every bar has been on screen for a full tick (238 × 250ms). */
export function playShouldSettle(elapsedMs, barCount = INTRADAY_BAR_COUNT, barMs = INTRADAY_BAR_MS) {
  return elapsedMs >= barCount * barMs;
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
 */
export function applyTrade(pos, { side, priceCents, index }) {
  if (!Number.isInteger(priceCents) || priceCents <= 0) {
    return { ok: false, reason: side === "sell" ? "empty" : "cash" };
  }
  if (side === "buy") {
    if (pos.shares >= INTRADAY_MAX_SHARES) return { ok: false, reason: "full" };
    if (pos.cashCents < priceCents) return { ok: false, reason: "cash" };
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

/** 收益率换成基点（1 bp = 0.01%），和 returnTone 的四舍五入对齐。 */
export function returnBps(ratio) {
  if (!Number.isFinite(ratio)) return null;
  const bps = Math.round(ratio * 10000);
  return Object.is(bps, -0) ? 0 : bps;
}

const MAX_PRICE_CENTS = 100_000_000;
const MAX_TRADES = INTRADAY_BAR_COUNT * 2;

function priceOk(cents) {
  return Number.isInteger(cents) && cents > 0 && cents <= MAX_PRICE_CENTS;
}

/**
 * 用上报的成交按玩法规则重放，再结算。
 * 不信客户端自己算的收益率。成交顺序必须沿分时往前，同一分钟可以先卖再买。
 * @returns {{ ok: true, result: object, tradeCount: number, buyCount: number, sellCount: number }
 *   | { ok: false, reason: string }}
 */
export function replayIntradaySettlement({ prevCloseCents, closeCents, trades }) {
  if (!priceOk(prevCloseCents)) return { ok: false, reason: "prevClose" };
  if (!priceOk(closeCents)) return { ok: false, reason: "close" };
  if (!Array.isArray(trades) || trades.length > MAX_TRADES) return { ok: false, reason: "trades" };
  let pos = createPosition(prevCloseCents);
  let lastIndex = -1;
  for (const trade of trades) {
    if (!trade || (trade.side !== "buy" && trade.side !== "sell")) return { ok: false, reason: "trade" };
    if (!priceOk(trade.priceCents)) return { ok: false, reason: "price" };
    if (!Number.isInteger(trade.index) || trade.index < 0 || trade.index >= INTRADAY_BAR_COUNT || trade.index < lastIndex) {
      return { ok: false, reason: "index" };
    }
    lastIndex = trade.index;
    const next = applyTrade(pos, { side: trade.side, priceCents: trade.priceCents, index: trade.index });
    if (!next.ok) return { ok: false, reason: next.reason };
    pos = next.pos;
  }
  let buyCount = 0;
  for (const trade of pos.trades) if (trade.side === "buy") buyCount += 1;
  return {
    ok: true,
    result: settleIntraday(pos, closeCents),
    tradeCount: pos.trades.length,
    buyCount,
    sellCount: pos.trades.length - buyCount,
  };
}

/** 结算上报正文。只带重算需要的字段，不带玩家端已经算好的收益率。 */
export function intradaySettlementBody({ stockCode, tradeDate, prevCloseCents, closeCents, trades }) {
  return {
    stockCode,
    tradeDate,
    prevCloseCents,
    closeCents,
    trades: (Array.isArray(trades) ? trades : []).map((trade) => ({
      side: trade.side,
      priceCents: trade.priceCents,
      index: trade.index,
    })),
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
