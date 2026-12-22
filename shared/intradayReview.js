/**
 * 分时局「深度复盘」— 纯模拟，不改结算。
 * 把某一笔已成交的买卖挪到另一分钟，按 shared/intraday.js 重放整条买卖链，
 * 只保留现金 / 持仓（0..2 份、T+0）全程合法的分钟。
 */

import {
  INTRADAY_BAR_COUNT,
  INTRADAY_TIMES,
  applyTrade,
  barCloseCents,
  createPosition,
  intradayCoinSettlement,
  settleIntraday,
} from "./intraday.js";

export const INTRADAY_REVIEW_PRICE = 20;

function cloneTrade(trade, bars) {
  const index = trade.index;
  const priceCents = Number.isInteger(trade.priceCents)
    ? trade.priceCents
    : barCloseCents(bars, index);
  return { side: trade.side, index, priceCents };
}

export function replayIntradayTrades(prevCloseCents, bars, trades) {
  if (!Number.isInteger(prevCloseCents) || prevCloseCents <= 0) {
    return { ok: false, reason: "prev" };
  }
  if (!Array.isArray(bars) || !bars.length) return { ok: false, reason: "bars" };
  let pos = createPosition(prevCloseCents);
  const filled = [];
  for (const raw of trades || []) {
    if (!raw || (raw.side !== "buy" && raw.side !== "sell") || !Number.isInteger(raw.index)) {
      return { ok: false, reason: "trade" };
    }
    if (raw.index < 0 || raw.index >= bars.length) return { ok: false, reason: "index" };
    if (filled.length && raw.index < filled[filled.length - 1].index) {
      return { ok: false, reason: "order" };
    }
    const priceCents = barCloseCents(bars, raw.index);
    const next = applyTrade(pos, { side: raw.side, priceCents, index: raw.index });
    if (!next.ok) return { ok: false, reason: next.reason, pos };
    pos = next.pos;
    filled.push({ side: raw.side, index: raw.index, priceCents });
  }
  const close = barCloseCents(bars, bars.length - 1);
  const result = settleIntraday(pos, close);
  return { ok: true, pos, trades: filled, result };
}

function neighborBounds(trades, tradeIndex, barCount) {
  const last = Math.max(0, barCount - 1);
  const prev = tradeIndex > 0 ? trades[tradeIndex - 1] : null;
  const next = tradeIndex < trades.length - 1 ? trades[tradeIndex + 1] : null;
  let min = prev ? prev.index + 1 : 0;
  let max = next ? next.index - 1 : last;
  min = Math.max(0, min);
  max = Math.min(last, max);
  return { min, max };
}

function withMovedTrade(trades, tradeIndex, newBarIndex, bars) {
  return trades.map((trade, i) => {
    if (i !== tradeIndex) return cloneTrade(trade, bars);
    return {
      side: trade.side,
      index: newBarIndex,
      priceCents: barCloseCents(bars, newBarIndex),
    };
  });
}

/**
 * Legal minutes for one existing trade: strictly between neighbors when that
 * window is non-empty, always keeping the original minute, then filtered by a
 * full applyTrade replay.
 */
export function legalReviewIndices({ bars, prevCloseCents, trades, tradeIndex }) {
  const list = Array.isArray(trades) ? trades : [];
  if (!list.length || !Number.isInteger(tradeIndex) || tradeIndex < 0 || tradeIndex >= list.length) {
    return [];
  }
  const barCount = Array.isArray(bars) ? bars.length : 0;
  if (!barCount) return [];
  const original = list[tradeIndex];
  if (!original || !Number.isInteger(original.index)) return [];
  const { min, max } = neighborBounds(list, tradeIndex, barCount);
  const candidates = new Set();
  if (min <= max) {
    for (let i = min; i <= max; i += 1) candidates.add(i);
  }
  candidates.add(original.index);
  const legal = [];
  for (const index of [...candidates].sort((a, b) => a - b)) {
    if (index < 0 || index >= barCount) continue;
    const moved = withMovedTrade(list, tradeIndex, index, bars);
    const replayed = replayIntradayTrades(prevCloseCents, bars, moved);
    if (replayed.ok) legal.push(index);
  }
  return legal;
}

export function snapReviewIndex(candidate, legal) {
  if (!Array.isArray(legal) || !legal.length) return null;
  const n = Number(candidate);
  if (!Number.isFinite(n)) return legal[0];
  let best = legal[0];
  let bestDist = Math.abs(best - n);
  for (let i = 1; i < legal.length; i += 1) {
    const idx = legal[i];
    const dist = Math.abs(idx - n);
    if (dist < bestDist || (dist === bestDist && idx < best)) {
      best = idx;
      bestDist = dist;
    }
  }
  return best;
}

function moneyOf(stake, tReturn) {
  if (!Number.isInteger(stake) || stake <= 0) {
    return { stake: 0, profit: 0, fee: 0, payout: 0, net: 0 };
  }
  return intradayCoinSettlement(stake, tReturn);
}

export function simulateMovedTrade({
  bars,
  prevCloseCents,
  stake,
  trades,
  tradeIndex,
  newBarIndex,
}) {
  const original = replayIntradayTrades(prevCloseCents, bars, trades);
  if (!original.ok) return { ok: false, reason: original.reason };
  const legal = legalReviewIndices({ bars, prevCloseCents, trades, tradeIndex });
  const snapped = snapReviewIndex(newBarIndex, legal);
  if (snapped == null) return { ok: false, reason: "illegal" };
  const moved = withMovedTrade(trades, tradeIndex, snapped, bars);
  const simulated = replayIntradayTrades(prevCloseCents, bars, moved);
  if (!simulated.ok) return { ok: false, reason: simulated.reason };
  const origMoney = moneyOf(stake, original.result.tReturn);
  const simMoney = moneyOf(stake, simulated.result.tReturn);
  const trade = simulated.trades[tradeIndex];
  const actual = original.trades[tradeIndex];
  return {
    ok: true,
    legal,
    snappedIndex: snapped,
    actual,
    simulated: trade,
    originalResult: original.result,
    simulatedResult: simulated.result,
    originalMoney: origMoney,
    simulatedMoney: simMoney,
    tReturnDeltaPp: (simulated.result.tReturn - original.result.tReturn) * 100,
    coinDelta: simMoney.net - origMoney.net,
    priceCents: trade.priceCents,
  };
}

function bestUpsideForTrade(input, tradeIndex) {
  const legal = legalReviewIndices({ ...input, tradeIndex });
  const original = replayIntradayTrades(input.prevCloseCents, input.bars, input.trades);
  if (!original.ok) return { upside: -Infinity, bestIndex: null };
  let best = original.result.tReturn;
  let bestIndex = input.trades[tradeIndex].index;
  for (const index of legal) {
    const moved = withMovedTrade(input.trades, tradeIndex, index, input.bars);
    const simulated = replayIntradayTrades(input.prevCloseCents, input.bars, moved);
    if (!simulated.ok) continue;
    if (simulated.result.tReturn > best) {
      best = simulated.result.tReturn;
      bestIndex = index;
    }
  }
  return { upside: best - original.result.tReturn, bestIndex };
}

/** Default selected trade: highest potential upside, else last sell, else last trade. */
export function pickDefaultReviewTrade(input) {
  const trades = Array.isArray(input.trades) ? input.trades : [];
  if (!trades.length) return 0;
  let bestIdx = -1;
  let bestUpside = 0;
  for (let i = 0; i < trades.length; i += 1) {
    const { upside } = bestUpsideForTrade(input, i);
    if (upside > bestUpside) {
      bestUpside = upside;
      bestIdx = i;
    }
  }
  if (bestIdx >= 0) return bestIdx;
  for (let i = trades.length - 1; i >= 0; i -= 1) {
    if (trades[i] && trades[i].side === "sell") return i;
  }
  return trades.length - 1;
}

export function reviewHeadline(trades) {
  const list = Array.isArray(trades) ? trades : [];
  if (list.some((t) => t && t.side === "sell")) return "如果晚点卖，这局能多赚多少？";
  if (list.length) return "如果换个时机出手，能多赚多少？";
  return "如果换个时机出手，能多赚多少？";
}

export function reviewTimeLabel(index, times = INTRADAY_TIMES) {
  return times[index] || "";
}

export function reviewBarCount(bars) {
  return Array.isArray(bars) && bars.length ? bars.length : INTRADAY_BAR_COUNT;
}
