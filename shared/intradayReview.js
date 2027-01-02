/**
 * 分时局「深度复盘」— 纯模拟，不改结算。
 * 把某一笔已成交的买卖挪到另一分钟，按 shared/intraday.js 重放整条买卖链，
 * 按对应模式重放：单人检查现金，双人允许透支，两者都限制持仓为 0..2 份。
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

export function replayIntradayTrades(prevCloseCents, bars, trades, allowDebt = false) {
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
    const next = applyTrade(pos, { side: raw.side, priceCents, index: raw.index, allowDebt });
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
export function legalReviewIndices({ bars, prevCloseCents, trades, tradeIndex, allowDebt = false }) {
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
    const replayed = replayIntradayTrades(prevCloseCents, bars, moved, allowDebt);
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
  allowDebt = false,
}) {
  const original = replayIntradayTrades(prevCloseCents, bars, trades, allowDebt);
  if (!original.ok) return { ok: false, reason: original.reason };
  const legal = legalReviewIndices({ bars, prevCloseCents, trades, tradeIndex, allowDebt });
  const snapped = snapReviewIndex(newBarIndex, legal);
  if (snapped == null) return { ok: false, reason: "illegal" };
  const moved = withMovedTrade(trades, tradeIndex, snapped, bars);
  const simulated = replayIntradayTrades(prevCloseCents, bars, moved, allowDebt);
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
  const original = replayIntradayTrades(input.prevCloseCents, input.bars, input.trades, input.allowDebt);
  if (!original.ok) return { upside: -Infinity, bestIndex: null };
  let best = original.result.tReturn;
  let bestIndex = input.trades[tradeIndex].index;
  for (const index of legal) {
    const moved = withMovedTrade(input.trades, tradeIndex, index, input.bars);
    const simulated = replayIntradayTrades(input.prevCloseCents, input.bars, moved, input.allowDebt);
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

function sessionMetrics(bars, prevCloseCents, trades, allowDebt = false) {
  const prices = (bars || []).map(barPrice);
  const vols = (bars || []).map(barVolume);
  const vwap = intradayDayVwapCents(bars);
  const pattern = classifyIntradayPattern(bars);
  const filled = filledTrades(bars, trades);
  const replayed = replayIntradayTrades(prevCloseCents, bars, filled, allowDebt);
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

export function classifyReviewDaoqian(bars, prevCloseCents, trades, allowDebt = false) {
  const m = sessionMetrics(bars, prevCloseCents, trades, allowDebt);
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

export const REVIEW_BOTS = Object.freeze(["杭州小韭菜", "波段菠菜机", "追涨小白条"]);

export function resolveReviewPlayerNickname(raw, { guest = false } = {}) {
  const nick = String(raw || "").trim();
  if (nick) return nick;
  return guest ? "神秘散户" : "本局玩家";
}

function floor(nick, text, reply = false) {
  return { nick, text, reply };
}

const SOLD_EARLY_THREADS = [
  [
    floor("{player}", "先跑了祝兄弟们发财"),
    floor("追涨小白条", "都是你们这些人在砸盘，本来要涨停的！", true),
    floor("杭州小韭菜", "天天唱多吸引小散进来，散户多的股票会涨吗？不知你是托还是傻？", true),
  ],
  [
    floor("{player}", "憋不住了，再见，外面涨得太好了，这里浪费时间"),
    floor("追涨小白条", "今天清掉跑路的，想做T的出了再买回的又要拍大腿了，老老实实放着多好", true),
    floor("波段菠菜机", "买了还唱空的人，是希望亏钱吗？肯定是托", true),
  ],
];

const GUBA_THREADS = {
  "sold-early": SOLD_EARLY_THREADS,
  "sold-early-morning": SOLD_EARLY_THREADS,
  "bought-top": [
    [
      floor("{player}", "刚补仓，筹码焊死，谁也别想骗我下车！"),
      floor("波段菠菜机", "你不是说上涨浪开始了吗，又错了吧", true),
      floor("杭州小韭菜", "这是精神不好了吗", true),
    ],
    [
      floor("{player}", "随时拉涨停"),
      floor("波段菠菜机", "想啥呢，跌的时候咋不停牌核查？", true),
      floor("追涨小白条", "那几个天天唱空的，手里肯定没股票，就是眼红！", true),
    ],
  ],
  overtrade: [
    [
      floor("{player}", "这股，再也不要死拿了，必须做T，狠狠做T！！！！"),
      floor("波段菠菜机", "做T? 容易精神分裂", true),
      floor("杭州小韭菜", "没水平，菜，不懂以后就少发帖", true),
    ],
    [
      floor("{player}", "走成这样，那只能该t就t了，有本事你让我t飞"),
      floor("杭州小韭菜", "真是个找骂的！", true),
      floor("追涨小白条", "我离场它就会涨，我装死它继续跌，大师，此局何解？", true),
    ],
  ],
  textbook: [
    [
      floor("{player}", "走成这样，那只能该t就t了，有本事你让我t飞"),
      floor("追涨小白条", "也就这一次能蒙对，迟早翻车", true),
      floor("杭州小韭菜", "只有亏钱的人才会在这里酸，真正的赢家都在默默加仓！", true),
    ],
    [
      floor("{player}", "这股，再也不要死拿了，必须做T，狠狠做T！！！！"),
      floor("波段菠菜机", "大家举报那个ID，他就是个黑嘴，专门骗筹码的！", true),
      floor("杭州小韭菜", "只有亏钱的人才会在这里酸，真正的赢家都在默默加仓！", true),
    ],
  ],
  "hold-win": [
    [
      floor("{player}", "我唱多，我天天唱多，因为我持有，套了的想解套，没套的想赚钱，所以我唱多"),
      floor("追涨小白条", "今天清掉跑路的，想做T的出了再买回的又要拍大腿了，老老实实放着多好", true),
      floor("波段菠菜机", "也就这一次能蒙对，迟早翻车", true),
    ],
  ],
  "hold-drop": [
    [
      floor("{player}", "清仓了吗？不可能清仓啊，清什么仓啊？挣钱的时候不清仓，现在套着亏钱清仓？"),
      floor("波段菠菜机", "不要幻想，割肉跑路", true),
      floor("杭州小韭菜", "我真顶不住了，我太难了……这次能回本真的再也不玩了", true),
    ],
    [
      floor("{player}", "涨两分老费力，跌三毛比谁都快！主力就是恶庄"),
      floor("追涨小白条", "外面都涨疯了，大傻春你在干什么！", true),
      floor("波段菠菜机", "不要幻想，割肉跑路", true),
    ],
  ],
  "small-win": [
    [
      floor("{player}", "先跑了祝兄弟们发财"),
      floor("追涨小白条", "随时拉涨停", true),
      floor("杭州小韭菜", "想啥呢", true),
    ],
  ],
  "near-miss": [
    [
      floor("{player}", "我离场它就会涨，我装死它继续跌，大师，此局何解？"),
      floor("波段菠菜机", "没水平，菜，不懂以后就少发帖", true),
      floor("追涨小白条", "上次高开没敢追结果连板，这回又看着回踩干瞪眼", true),
    ],
  ],
};

function sellWhenLabel(bars, trades) {
  const sells = (trades || []).filter((t) => t && t.side === "sell" && Number.isInteger(t.index));
  if (!sells.length) return "盘中";
  const idx = sells[0].index;
  if (Array.isArray(bars) && bars.length === INTRADAY_TIMES.length) {
    const time = INTRADAY_TIMES[idx] || "";
    if (time && time <= "11:30") return "早盘";
    if (time) return "午后";
  }
  return idx < Math.floor((bars || []).length / 2) ? "早盘" : "午后";
}

function fillFacts(text, facts) {
  return String(text || "")
    .replaceAll("{n}", String(facts.tradeCount))
    .replaceAll("{pattern}", facts.pattern)
    .replaceAll("{when}", facts.sellWhen);
}

/**
 * Free-zone settlement commentary. Forum voice, no optimal minute / price / capture spoilers.
 */
export function intradayReviewCommentary({
  bars, prevCloseCents, trades, playerNickname, guest = false, allowDebt = false,
} = {}) {
  const list = Array.isArray(bars) ? bars : [];
  const filled = Array.isArray(trades) ? trades : [];
  const pattern = classifyIntradayPattern(list);
  const kind = classifyReviewDaoqian(list, prevCloseCents, filled, allowDebt);
  const seed = hashSeed(list, filled);
  const tag = DAOQIAN_TAGS[kind] || DAOQIAN_TAGS["near-miss"];
  const player = resolveReviewPlayerNickname(playerNickname, { guest });
  let copyKey = kind;
  if (kind === "sold-early") {
    const metrics = sessionMetrics(list, prevCloseCents, filled, allowDebt);
    const bounceAt = soldEarlyBounceIndex(metrics);
    if (bounceIsMorning(list, bounceAt)) copyKey = "sold-early-morning";
  }
  const variants = GUBA_THREADS[copyKey] || GUBA_THREADS["near-miss"];
  const facts = {
    tradeCount: filled.length,
    pattern,
    sellWhen: sellWhenLabel(list, filled),
  };
  const comments = pickTemplate(variants, seed).map((item, index) => ({
    nick: item.nick === "{player}" ? player : item.nick,
    text: fillFacts(item.text, facts),
    reply: !!item.reply,
    op: index === 0,
  }));
  const header = `站内热评 · 【${tag}】`;
  const body = comments.map((c) => `${c.op ? "楼主 " : ""}${c.reply ? "回复 " : ""}${c.nick}：${c.text}`).join("\n");
  return {
    pattern,
    kind,
    tag,
    playerNickname: player,
    header,
    comments,
    body,
    text: `${header}\n${body}`,
  };
}

/** Highest-return legal minute for one existing trade. */
export function findBestTradeIndex(input) {
  const { bars, prevCloseCents, trades, tradeIndex, allowDebt } = input;
  const legal = legalReviewIndices(input);
  let bestIndex = null;
  let bestReturn = -Infinity;
  // Candidates are already legal. Do not enumerate the whole window again per minute.
  for (const index of legal) {
    const moved = withMovedTrade(trades, tradeIndex, index, bars);
    const sim = replayIntradayTrades(prevCloseCents, bars, moved, allowDebt);
    if (sim.ok && sim.result.tReturn > bestReturn) {
      bestReturn = sim.result.tReturn;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function optimalTReturn(bars, prevCloseCents, allowDebt) {
  const close = barPrice(bars[bars.length - 1]);
  const hold = settleIntraday(createPosition(prevCloseCents), close);
  const plan = intradayBestRoundTrip(bars, prevCloseCents, allowDebt);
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
  bars, prevCloseCents, stake, trades, tradeIndex, allowDebt = false,
} = {}) {
  const list = Array.isArray(bars) ? bars : [];
  const filled = Array.isArray(trades) ? trades : [];
  if (!list.length) {
    return { planText: "", captureText: "", vwapText: "" };
  }
  const m = sessionMetrics(list, prevCloseCents, filled, allowDebt);
  const optimal = optimalTReturn(list, prevCloseCents, allowDebt);
  const actualPct = capturePct(m.result.tReturn, optimal.tReturn);
  let bestReturn = m.result.tReturn;
  if (filled.length && Number.isInteger(tradeIndex)) {
    const bestIdx = findBestTradeIndex({
      bars: list, prevCloseCents, stake, trades: filled, tradeIndex, allowDebt,
    });
    if (bestIdx != null) {
      const sim = simulateMovedTrade({
        bars: list, prevCloseCents, stake, trades: filled, tradeIndex, allowDebt, newBarIndex: bestIdx,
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
