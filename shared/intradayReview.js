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
  calcIntradayGrade,
  centsToYuan,
  createPosition,
  intradayBestRoundTrip,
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

function barPrice(row) {
  return Array.isArray(row) ? row[0] : row;
}

function barVolume(row) {
  return Array.isArray(row) ? Number(row[1]) || 0 : 0;
}

/** Day VWAP in cents. Volume-weighted when volume > 0, otherwise the mean close. */
export function intradayDayVwapCents(bars) {
  const list = Array.isArray(bars) ? bars : [];
  if (!list.length) return null;
  let pv = 0;
  let vol = 0;
  let sum = 0;
  let n = 0;
  for (const row of list) {
    const px = barPrice(row);
    if (!Number.isFinite(px)) continue;
    sum += px;
    n += 1;
    const v = barVolume(row);
    if (v > 0) {
      pv += px * v;
      vol += v;
    }
  }
  if (vol > 0) return pv / vol;
  return n ? sum / n : null;
}

export function classifyIntradayPattern(bars) {
  const list = Array.isArray(bars) ? bars : [];
  if (list.length < 2) return "横盘织布";
  const prices = list.map(barPrice);
  const open = prices[0];
  const close = prices[prices.length - 1];
  let high = prices[0];
  let low = prices[0];
  let highIdx = 0;
  let lowIdx = 0;
  for (let i = 1; i < prices.length; i += 1) {
    if (prices[i] > high) {
      high = prices[i];
      highIdx = i;
    }
    if (prices[i] < low) {
      low = prices[i];
      lowIdx = i;
    }
  }
  const range = Math.max(1, high - low);
  const base = Math.max(1, open);
  const amp = range / base;
  const closePos = (close - low) / range;
  const morning = Math.floor(prices.length * 0.4);
  if (amp < 0.008) return "横盘织布";
  if (lowIdx <= morning && closePos >= 0.62 && (open - low) / range >= 0.35) return "早盘深 V";
  if (
    highIdx > 0
    && high > open
    && highIdx <= Math.floor(prices.length * 0.55)
    && closePos <= 0.42
    && (high - close) / range >= 0.4
  ) {
    return "冲高回落";
  }
  if (close > open && closePos >= 0.72 && (open - low) / range <= 0.35) return "单边走强";
  if (close < open && closePos <= 0.28 && (high - open) / range <= 0.35) return "单边阴跌";
  if (amp >= 0.018) return "宽幅震荡";
  return "横盘织布";
}

function hashSeed(bars, trades) {
  let h = 2166136261;
  const mix = (n) => {
    h ^= n >>> 0;
    h = Math.imul(h, 16777619);
  };
  for (const row of bars || []) {
    mix(barPrice(row) || 0);
    mix(barVolume(row));
  }
  for (const t of trades || []) {
    mix(t && t.side === "buy" ? 1 : 2);
    mix((t && t.index) || 0);
  }
  return h >>> 0;
}

function pickTemplate(list, seed) {
  return list[seed % list.length];
}

function filledTrades(bars, trades) {
  return (trades || []).map((t) => ({
    side: t.side,
    index: t.index,
    priceCents: Number.isInteger(t.priceCents) ? t.priceCents : barPrice(bars[t.index]),
  }));
}

function sessionMetrics(bars, prevCloseCents, trades) {
  const prices = (bars || []).map(barPrice);
  const vols = (bars || []).map(barVolume);
  const vwap = intradayDayVwapCents(bars);
  const pattern = classifyIntradayPattern(bars);
  const filled = filledTrades(bars, trades);
  const replayed = replayIntradayTrades(prevCloseCents, bars, filled);
  const close = prices[prices.length - 1];
  const hold = settleIntraday(createPosition(prevCloseCents), close);
  const result = replayed.ok ? replayed.result : hold;
  let high = prices[0];
  let low = prices[0];
  for (const px of prices) {
    if (px > high) high = px;
    if (px < low) low = px;
  }
  const range = Math.max(1, high - low);
  const sells = filled.filter((t) => t.side === "sell");
  const buys = filled.filter((t) => t.side === "buy");
  const avgVol = vols.reduce((a, b) => a + b, 0) / Math.max(1, vols.length);
  return {
    prices, vols, vwap, pattern, filled, result, hold, high, low, range, sells, buys, avgVol, close,
    open: prices[0],
  };
}

function soldEarlyBounceIndex(m) {
  if (!m.sells.length || !Number.isFinite(m.vwap)) return null;
  let bounceAt = null;
  for (const s of m.sells) {
    if (s.priceCents > m.vwap) continue;
    let laterHigh = s.priceCents;
    let laterAt = s.index;
    for (let i = s.index + 1; i < m.prices.length; i += 1) {
      if (m.prices[i] > laterHigh) {
        laterHigh = m.prices[i];
        laterAt = i;
      }
    }
    if (laterHigh - s.priceCents >= m.range * 0.28) {
      if (bounceAt == null || laterAt < bounceAt) bounceAt = laterAt;
    }
  }
  return bounceAt;
}

function soldTooEarly(m) {
  return soldEarlyBounceIndex(m) != null;
}

function bounceIsMorning(bars, bounceIndex) {
  if (!Number.isInteger(bounceIndex) || bounceIndex < 0) return false;
  if (Array.isArray(bars) && bars.length === INTRADAY_TIMES.length) {
    const time = INTRADAY_TIMES[bounceIndex] || "";
    return time !== "" && time <= "11:30";
  }
  return bounceIndex < Math.floor((bars || []).length / 2);
}

function boughtTheTop(m) {
  if (!m.buys.length || !Number.isFinite(m.vwap)) return false;
  return m.buys.some((b) => {
    const topBand = b.priceCents >= m.low + m.range * 0.85;
    const rich = b.priceCents >= m.vwap * 1.004;
    if (!topBand && !rich) return false;
    let laterLow = b.priceCents;
    for (let i = b.index + 1; i < m.prices.length; i += 1) {
      if (m.prices[i] < laterLow) laterLow = m.prices[i];
    }
    return b.priceCents - laterLow >= m.range * 0.22 || m.close < b.priceCents;
  });
}

function textbookTape(m) {
  if (!(m.result.alpha > 0.0012)) return false;
  const cheapBuy = m.buys.some((b) => Number.isFinite(m.vwap) && b.priceCents <= m.vwap);
  const highSell = m.sells.some((s) => s.priceCents >= m.low + m.range * 0.7);
  return cheapBuy || highSell || m.filled.length === 0;
}

export function classifyReviewDaoqian(bars, prevCloseCents, trades) {
  const m = sessionMetrics(bars, prevCloseCents, trades);
  const n = m.filled.length;
  if (n === 0) {
    if (m.pattern === "单边阴跌" || m.close < m.open || m.hold.holdReturn < 0) return "hold-drop";
    return "hold-win";
  }
  if (textbookTape(m) && m.result.alpha > 0.0012) return "textbook";
  if (soldTooEarly(m)) return "sold-early";
  if (boughtTheTop(m)) return "bought-top";
  if (n >= 5 || (n >= 4 && m.result.alpha <= 0) || (n >= 3 && m.result.alpha < -0.001)) return "overtrade";
  if (m.result.alpha > 0.00025) return "small-win";
  if (m.result.alpha >= -0.0012) return "near-miss";
  return "overtrade";
}

export const DAOQIAN_TAGS = Object.freeze({
  "sold-early": "卖在黎明前",
  "bought-top": "山顶哨兵",
  overtrade: "券商慈善家",
  textbook: "主力肚里的蛔虫",
  "hold-win": "筹码焊死",
  "hold-drop": "我不卖你就割不了我",
  "small-win": "小赚即安",
  "near-miss": "微亏小搓",
});

const DAOQIAN_COPY = {
  "sold-early": [
    "早盘刚砸两下你就慌着交筹码，卖价还压在分时均价底下，活脱脱给主力当了回下车垫脚石。前脚刚走，午后人家反手拉起来，手里但凡多捂一会儿，哪至于收盘拍大腿。",
    "这卖点看着干脆，其实卖在均价线下面，后面那波拉升你基本没吃着。股吧里最常见的剧本就是我一走它就涨，这局你算是把这句老话又演了一遍。",
  ],
  "sold-early-morning": [
    "早盘刚砸两下你就慌着交筹码，卖价还压在分时均价底下，活脱脱给主力当了回下车垫脚石。前脚刚走，没过多久人家反手就拉起来，手里但凡多捂一会儿，哪至于收盘拍大腿。",
    "这卖点看着干脆，其实卖在均价线下面，转头人家反手就拉起来，后面那波你基本没吃着。股吧里最常见的剧本就是我一走它就涨，这局你算是把这句老话又演了一遍。",
  ],
  "bought-top": [
    "盘中那波急拉看着像要起飞，你手速比游资还快，直接冲到均价线上头接了盘。结果主力借着拉升顺手派发，等你反应过来，人家已经下山，留你在高位吹风。",
    "高位那一笔买得太着急，价格已经顶在当天振幅的上沿附近。后面一分时回落，账面上立刻难受，典型的山顶站岗，连个像样的缓冲都没有。",
  ],
  overtrade: [
    "这一局手是真没闲着，来回倒腾了好几笔，气势看着像在跟量化掰手腕，收盘一算还没躺平不动赚得多。忙活半天筹码越做越贵，纯纯图了个手忙脚乱。",
    "买卖按得挺勤，节奏却没踩在点子上。做 T 做成了反 T，手续感和忙乱感都有了，收益反而不如把底仓拿到收盘，这波属于越努力越心酸。",
  ],
  textbook: [
    "别人盘中吓得喊割肉，你反手在分时均价底下稳稳低吸，拉升段又干脆落袋，把洗盘那点小心思拿捏得死死的。这一把做完，评论区高低得有人问你看没看过剧本。",
    "低吸和高抛都踩在均价线该在的一侧，做 T 收益明显跑赢死拿。这种盘感不像蒙的，倒像是把当天分时的脾气摸清楚了，收盘可以对着账户喝口汤。",
  ],
  "hold-win": [
    "任凭盘中怎么洗盘震荡，你直接装死把筹码焊死，一口气拿到收盘。这波叫以不变应万变，把那些手痒做 T 结果做飞的兄弟按在地上摩擦了一回。",
    "今天你一笔都没动，底仓却吃到了该吃的那截肉。有时候最好的操作就是管住手，看着别人追涨杀跌，自己把收盘价稳稳装进自己口袋里。",
  ],
  "hold-drop": [
    "今天这分时一路往下滑，像样的反抽都没给几次，你硬是一动不动从头扛到尾。主打一个只要我不卖就割不了我，可这种阴跌盘，盘中高抛躲一段会好受些。",
    "全天偏弱，你却选择关灯吃面式持股。扛是扛住了，账户也跟着阴跌走完。下次再遇到这种没有承接的盘，先让自己从车上跳下来喘口气也不丢人。",
  ],
  "small-win": [
    "节奏踩得还算稳，没被主力牵着鼻子乱追，落袋虽说不算暴富，但起码没交学费。真要说遗憾，就是胆子还能再大一点点，今天这振幅原本够再多吃一口。",
    "小赚离场，心态没崩，买卖也没追在最尴尬的位置。这种局最适合复盘：不是大错，是还能把同一笔买卖再磨细一点，汤可以再稠一些。",
  ],
  "near-miss": [
    "大方向其实没看歪，就是下手早了半拍，刚好卡在洗盘的节骨眼上。股吧老哥常说我一走它就涨，我装死它就跌，这局算是让你亲身体验了一把。",
    "差一点点就能把节奏做顺，结果买卖都偏了半步。不是完全看反，是进出的时机不够巧，收盘回头看会有点拍大腿，但也不至于伤筋动骨。",
  ],
};

function chineseLen(text) {
  return [...String(text || "")].filter((ch) => ch.trim()).length;
}

/**
 * Free-zone settlement commentary. Forum voice, no optimal minute / price / capture spoilers.
 */
export function intradayReviewCommentary({ bars, prevCloseCents, trades } = {}) {
  const list = Array.isArray(bars) ? bars : [];
  const filled = Array.isArray(trades) ? trades : [];
  const pattern = classifyIntradayPattern(list);
  const kind = classifyReviewDaoqian(list, prevCloseCents, filled);
  const seed = hashSeed(list, filled);
  const tag = DAOQIAN_TAGS[kind] || DAOQIAN_TAGS["near-miss"];
  let copyKey = kind;
  if (kind === "sold-early") {
    const metrics = sessionMetrics(list, prevCloseCents, filled);
    const bounceAt = soldEarlyBounceIndex(metrics);
    if (bounceIsMorning(list, bounceAt)) copyKey = "sold-early-morning";
  }
  const body = pickTemplate(DAOQIAN_COPY[copyKey] || DAOQIAN_COPY["near-miss"], seed);
  const header = `【${tag}】· 今日形态：${pattern}`;
  return {
    pattern,
    kind,
    tag,
    header,
    body,
    text: `${header}\n${body}`,
    bodyLen: chineseLen(body),
  };
}

/** Highest-return legal minute for one existing trade. */
export function findBestTradeIndex({ bars, prevCloseCents, stake, trades, tradeIndex }) {
  const legal = legalReviewIndices({ bars, prevCloseCents, trades, tradeIndex });
  if (!legal.length) return null;
  let bestIndex = legal[0];
  let bestReturn = -Infinity;
  for (const index of legal) {
    const sim = simulateMovedTrade({
      bars, prevCloseCents, stake, trades, tradeIndex, newBarIndex: index,
    });
    if (!sim.ok) continue;
    if (sim.simulatedResult.tReturn > bestReturn) {
      bestReturn = sim.simulatedResult.tReturn;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function optimalTReturn(bars, prevCloseCents) {
  const close = barPrice(bars[bars.length - 1]);
  const hold = settleIntraday(createPosition(prevCloseCents), close);
  const plan = intradayBestRoundTrip(bars, prevCloseCents, false);
  if (!plan || plan.kind === "hold" || !(plan.extra > 0)) {
    return { plan, tReturn: hold.holdReturn, hold: true };
  }
  return { plan, tReturn: hold.holdReturn + plan.extra / (prevCloseCents * 2), hold: false };
}

function capturePct(actual, optimal) {
  if (!Number.isFinite(actual) || !Number.isFinite(optimal) || optimal <= 0) return null;
  const raw = (actual / optimal) * 100;
  if (!Number.isFinite(raw)) return null;
  return raw;
}

function captureCopy(actualPct, bestPct, optimal) {
  if (optimal.hold || !(optimal.tReturn > 0)) {
    return "当天单次最优接近拿着不动，捕获率按有没有跑赢死拿来看，不拿零去除。";
  }
  const left = actualPct == null ? "还没吃到这段波段" : actualPct >= 100 ? "已吃满单次最优" : `${Math.max(0, Math.round(actualPct))}%`;
  const right = bestPct == null ? "—" : bestPct >= 100 ? "可吃满" : `${Math.max(0, Math.round(bestPct))}%`;
  if (actualPct != null && actualPct >= 100) {
    return `波段捕获率已超过单次最优 → 改这笔最高仍可到 ${right}`;
  }
  return `波段捕获率 ${left} → 改这笔最高 ${right}`;
}

function planCopy(plan, bars) {
  if (!plan || plan.kind === "hold") return "理论最优：拿着底仓到收盘";
  const px = (i) => centsToYuan(barPrice(bars[i]));
  const at = (i) => INTRADAY_TIMES[i] || "";
  if (plan.kind === "sell-buy") {
    return `理论最优：${at(plan.sell)} 卖 ${px(plan.sell)} → ${at(plan.buy)} 买 ${px(plan.buy)}`;
  }
  return `理论最优：${at(plan.buy)} 买 ${px(plan.buy)} → ${at(plan.sell)} 卖 ${px(plan.sell)}`;
}

function vwapVolumeCopy(m) {
  if (!Number.isFinite(m.vwap)) return "今天量能数据不够完整，均价线只能先看着价格自己走。";
  const vwapYuan = (m.vwap / 100).toFixed(2);
  const sells = m.sells;
  const buys = m.buys;
  if (sells.length) {
    const avg = sells.reduce((s, t) => s + t.priceCents, 0) / sells.length;
    const gap = ((avg - m.vwap) / m.vwap) * 100;
    const morning = sells.filter((t) => t.index < m.prices.length * 0.4).length;
    const volHot = sells.some((t) => m.vols[t.index] > m.avgVol * 1.15);
    const side = gap < 0 ? "低于" : "高于";
    const where = morning ? "集中在早盘" : "分散在盘中";
    const volBit = volHot ? "放量分歧段" : "量能平常的时段";
    return `你的卖出均价${side}全天分时均价（${vwapYuan}）${Math.abs(gap).toFixed(2)}%，${where}${volBit}。`;
  }
  if (buys.length) {
    const avg = buys.reduce((s, t) => s + t.priceCents, 0) / buys.length;
    const gap = ((avg - m.vwap) / m.vwap) * 100;
    const side = gap < 0 ? "低于" : "高于";
    return `你的买入均价${side}全天分时均价（${vwapYuan}）${Math.abs(gap).toFixed(2)}%，对照均价线能看出这笔是低吸还是追高。`;
  }
  return `全天分时均价大约 ${vwapYuan}，你没有出手，收盘价相对均价线更能说明今天是强是弱。`;
}

/** Paid-zone hard numbers. Safe to show exact minutes and prices. */
export function intradayReviewProBreakdown({
  bars, prevCloseCents, stake, trades, tradeIndex,
} = {}) {
  const list = Array.isArray(bars) ? bars : [];
  const filled = Array.isArray(trades) ? trades : [];
  if (!list.length) {
    return { planText: "", captureText: "", vwapText: "" };
  }
  const m = sessionMetrics(list, prevCloseCents, filled);
  const optimal = optimalTReturn(list, prevCloseCents);
  const actualPct = capturePct(m.result.tReturn, optimal.tReturn);
  let bestReturn = m.result.tReturn;
  if (filled.length && Number.isInteger(tradeIndex)) {
    const bestIdx = findBestTradeIndex({
      bars: list, prevCloseCents, stake, trades: filled, tradeIndex,
    });
    if (bestIdx != null) {
      const sim = simulateMovedTrade({
        bars: list, prevCloseCents, stake, trades: filled, tradeIndex, newBarIndex: bestIdx,
      });
      if (sim.ok) bestReturn = sim.simulatedResult.tReturn;
    }
  }
  const bestPct = capturePct(bestReturn, optimal.tReturn);
  return {
    plan: optimal.plan,
    planText: planCopy(optimal.plan, list),
    captureText: captureCopy(actualPct, bestPct, optimal),
    vwapText: vwapVolumeCopy(m),
    actualGrade: calcIntradayGrade(m.result.tReturn),
    bestGrade: calcIntradayGrade(bestReturn),
  };
}

export function reviewGradeJump(actualTReturn, simTReturn) {
  const actual = calcIntradayGrade(actualTReturn);
  const simulated = calcIntradayGrade(simTReturn);
  if (actual.letter === simulated.letter) return `${simulated.letter} 级`;
  return `${actual.letter} → ${simulated.letter}`;
}
