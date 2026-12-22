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

export const REVIEW_BOTS = Object.freeze(["杭州小韭菜", "波段菠菜机", "追涨小白条"]);

export function resolveReviewPlayerNickname(raw, { guest = false } = {}) {
  const nick = String(raw || "").trim();
  if (nick) return nick;
  return guest ? "神秘散户" : "本局玩家";
}

function floor(nick, text, reply = false) {
  return { nick, text, reply };
}

const GUBA_THREADS = {
  "sold-early": [
    [
      floor("{player}", "我先跑了祝兄弟们发财！{when}刚砸两下，落袋为安懂不懂？谁知道午后还能不能撑住。"),
      floor("杭州小韭菜", "笑死，前脚刚喊发财，午后主力反手拉升，大腿拍肿了吧？马后炮都没你跑得快。", true),
      floor("波段菠菜机", "别吵了。卖在均价线下面还自我感动，这不叫纪律，叫给主力当垫脚石。小白条你也别跟着起哄。", true),
    ],
    [
      floor("{player}", "这局我倒腾了{n}笔，先撤为敬。跌的时候你们怎么不出来喊抄底？"),
      floor("追涨小白条", "你跑什么跑！空中加油还没开始呢，卖飞了哭都来不及，满仓干才是格局！", true),
      floor("杭州小韭菜", "小白条你消停点。楼主这是经典剧本：卖了天天喊崩盘，买了秒变孙悟空。", true),
    ],
    [
      floor("{player}", "{when}一哆嗦我就把筹码交了。谁知道这{pattern}后面还能不能撑住？我先跑是纪律。"),
      floor("波段菠菜机", "纪律？你这是手抖。后面那波拉升你基本没吃着，还好意思谈纪律。", true),
      floor("追涨小白条", "就是！早知道我满仓干，楼主你这波直接把我心态带崩了。", true),
    ],
  ],
  "sold-early-morning": [
    [
      floor("{player}", "我先跑了祝兄弟们发财！{when}刚砸两下，落袋为安懂不懂？谁知道后面还能不能撑住。"),
      floor("杭州小韭菜", "笑死，前脚刚喊发财，转头主力反手就拉起来，大腿拍肿了吧？马后炮都没你跑得快。", true),
      floor("波段菠菜机", "别吵了。卖在均价线下面还自我感动，这不叫纪律，叫给主力当垫脚石。", true),
    ],
    [
      floor("{player}", "这局我倒腾了{n}笔，先撤为敬。跌的时候你们怎么不出来喊抄底？"),
      floor("追涨小白条", "你跑什么跑！没过多久人家反手就拉起来，卖飞了哭都来不及，满仓干才是格局！", true),
      floor("杭州小韭菜", "小白条你消停点。楼主这是经典剧本：卖了天天喊崩盘，买了秒变孙悟空。", true),
    ],
    [
      floor("{player}", "{when}一哆嗦我就把筹码交了。谁知道这{pattern}后面还能不能撑住？我先跑是纪律。"),
      floor("波段菠菜机", "纪律？你这是手抖。转头人家反手就拉起来，你基本没吃着，还好意思谈纪律。", true),
      floor("追涨小白条", "就是！早知道我满仓干，楼主你这波直接把我心态带崩了。", true),
    ],
  ],
  "bought-top": [
    [
      floor("{player}", "盘中急拉我直接冲进去了，兄弟们这波是不是空中加油、马上起飞？今天可是{pattern}。"),
      floor("波段菠菜机", "起飞个头！主力正愁高点没人接盘呢，感谢老铁山顶站岗，风大记得穿秋裤。", true),
      floor("追涨小白条", "唱空的滚出去！缩量洗盘而已，拿不住就别玩，明天反包打你们脸！", true),
    ],
    [
      floor("{player}", "刚在均价线上头追进去就回落，主力是不是装监控天天盯着我这一份筹码？这局已经倒腾{n}笔了。"),
      floor("杭州小韭菜", "上午喊跌下来就是送钱，回落就问还能回本吗，翻脸比翻书还快，站内反向指标非你莫属。", true),
      floor("追涨小白条", "别骂楼主了，我已经准备明天开盘继续满仓干，你们这些空狗懂什么叫格局。", true),
    ],
    [
      floor("{player}", "高位我伸手了。急拉谁不心动？你们倒是提前喊顶啊，事后诸葛亮最烦。"),
      floor("波段菠菜机", "均价线上头伸手，回落立刻破防，这操作空狗看了都想给你颁奖。", true),
      floor("杭州小韭菜", "小白条你也别护着。山顶的风确实大，先把秋裤穿上再谈理想。", true),
    ],
  ],
  overtrade: [
    [
      floor("{player}", "这一局来回倒腾了{n}笔，手速拉满！懂不懂什么叫盘感？总比筹码焊死套三年强吧？"),
      floor("波段菠菜机", "醒醒吧，今天这{pattern}做 T 容易精神分裂，忙活半天筹码越做越贵，纯纯图个参与感。", true),
      floor("杭州小韭菜", "券商年底发年终奖必须给你磕一个。操作猛如虎，收盘一看还没装死的赚得多。", true),
    ],
    [
      floor("{player}", "少在这阴阳怪气！我这是在练做 T 纪律，有本事你们也做满全天。"),
      floor("杭州小韭菜", "高买低卖教科书，建议把交割单裱起来。每次你一卖我就知道该买了，马后炮都替你着急。", true),
      floor("追涨小白条", "楼主别听他们的，手速才是王道！满仓干，别怂！", true),
    ],
    [
      floor("{player}", "{n}笔买卖按得飞起，我这叫练习，你们这叫看热闹。"),
      floor("波段菠菜机", "练习？越做越像给券商冲业绩。振幅不够你这么折腾，节奏全乱了。", true),
      floor("杭州小韭菜", "小白条你先别鼓掌。你们俩一个手痒一个起哄，最后都是给主力抬轿子。", true),
    ],
  ],
  textbook: [
    [
      floor("{player}", "这波做 T 我自己都服。低吸高抛卡得死死的，评论区赶紧喊一声师傅带带我！"),
      floor("杭州小韭菜", "举报了！卡得比主力还准，你小子是不是坐庄家大腿上看盘的？下一步是不是要拉群收费？", true),
      floor("追涨小白条", "酸什么酸！人家敢在恐慌段低吸、拉升段兑现，你们光敲键盘当然吃不到肉！", true),
    ],
    [
      floor("{player}", "今天{pattern}，我把洗盘节奏踩死了。不服来辩。"),
      floor("波段菠菜机", "也就蒙对这一把。明天再来一局试试？大 A 专治各种飘了的股神。", true),
      floor("杭州小韭菜", "菠菜机你也别装冷静。真赚到的人早去加鸡腿了，谁理你们啊。", true),
    ],
    [
      floor("{player}", "这局{n}笔，低吸高抛都在点上。我先截图，明天打脸再说。"),
      floor("杭州小韭菜", "演，接着演。真有这水平早不在站内带节奏了，这套路我见多了。", true),
      floor("追涨小白条", "师傅带带我！明天我满仓跟着你干，空狗全部靠边站！", true),
    ],
  ],
  "hold-win": [
    [
      floor("{player}", "任凭盘中怎么洗盘震荡，我一动不动直接躺赢到收盘。那些手痒做 T 的是不是全 T 飞了？今天{pattern}。"),
      floor("追涨小白条", "笑死，纯属瞎猫碰上死耗子！要是今天来个冲高回落，你现在早跪着骂娘了！", true),
      floor("杭州小韭菜", "小白条你酸什么。承认别人躺赢很难吗？至少人家今天不用对着分时图心跳加速。", true),
    ],
    [
      floor("{player}", "一笔没动，肉却吃到了。手痒党今天可以下班了。"),
      floor("波段菠菜机", "躺赢一次就飘？下次阴跌你还焊死，看你还笑不笑得出来。", true),
      floor("追涨小白条", "我不管，明天我还是要满仓干。躺赢哪有追涨刺激！", true),
    ],
    [
      floor("{player}", "以不变应万变，今天把那些手痒做 T 的按住了。不服来辩。"),
      floor("波段菠菜机", "你那不叫格局，叫不敢动。真有本事做对一笔给我看看。", true),
      floor("杭州小韭菜", "别吵了，收盘账户说话。今天躺着的那位确实不用加戏，小白条你也消停。", true),
    ],
  ],
  "hold-drop": [
    [
      floor("{player}", "只要我不卖，主力就割不了我！今天这分时爱咋跌咋跌，筹码焊死谁也别想骗我下车！"),
      floor("波段菠菜机", "醒醒吧，一路阴跌连像样反抽都没给，你这不叫格局，叫关灯吃面硬撑。", true),
      floor("杭州小韭菜", "别劝了，骂着主力不松手，嘴上喊割肉心里想回本，站内谁不是这么过来的。", true),
    ],
    [
      floor("{player}", "今天{pattern}，我偏不卖。空狗越喊我越拿，看谁先破防。"),
      floor("波段菠菜机", "这不叫信仰，叫关灯吃面。反抽都没有，你还在给自己壮胆。", true),
      floor("追涨小白条", "楼主格局！焊死筹码！明天反包打他们脸！", true),
    ],
    [
      floor("{player}", "主力想骗筹？门都没有。我一动不动，看谁耗得过谁。"),
      floor("杭州小韭菜", "嘴硬可以，账户不会陪你演戏。阴跌盘里装死，晚上连加蛋的心情都没有。", true),
      floor("波段菠菜机", "小白条你别跟着喊格局。格局和硬扛就隔一层窗户纸，今天这盘面更像后者。", true),
    ],
  ],
  "small-win": [
    [
      floor("{player}", "没暴富，也没交学费。大 A 能红着出来就赢了一半人，这波我先喝口汤。"),
      floor("追涨小白条", "才喝口汤就急着跑，格局呢？今天{pattern}，原本还能再多吃一口，满仓干啊！", true),
      floor("杭州小韭菜", "小白条你消停。小赚离场不丢人，丢人的是明天又手痒。", true),
    ],
    [
      floor("{player}", "这局{n}笔，没被主力牵着跑。小赚就走，我不贪。"),
      floor("波段菠菜机", "就这还好意思叫操作？胆子比仓位还小，汤都没喝饱。", true),
      floor("杭州小韭菜", "菠菜机你也别太苛刻。活着离场已经赢了，追高的现在还在山顶吹风。", true),
    ],
    [
      floor("{player}", "小赚离场，心态没崩。你们追高的现在还好吗？"),
      floor("追涨小白条", "好什么好，我还想空中加油呢，楼主你跑得也太快了！", true),
      floor("波段菠菜机", "一个嫌少，一个知足。先把今天的汤喝完，明天开盘该交学费还是得交。", true),
    ],
  ],
  "near-miss": [
    [
      floor("{player}", "大方向其实没看歪，就是下手早了半拍。我一走它就涨，我装死它就跌，大师此局何解？"),
      floor("杭州小韭菜", "少怪主力，分明是你手太痒早了半拍。马后炮现在才来问何解？", true),
      floor("波段菠菜机", "承认吧，咱们散户就是专给市场提供流动性的。今天还是{pattern}。", true),
    ],
    [
      floor("{player}", "这局{n}笔，看着热闹，收盘就差那么一口气。主力洗盘专治手痒。"),
      floor("波段菠菜机", "不是盘口问题，是你抢跑。再早半拍，评论区还能再吵一轮。", true),
      floor("追涨小白条", "差一口气也比没上车强！明天我继续满仓干，不信这个邪！", true),
    ],
    [
      floor("{player}", "差一点就对了。早了半拍你们也知道？跌的时候怎么不说自己手痒？"),
      floor("杭州小韭菜", "经典剧本又演了一遍。卖了喊崩盘，买了变孙悟空，楼主你今天两样都占了。", true),
      floor("波段菠菜机", "小白条你先别起哄。明天开盘继续交学费，站内座位管够。", true),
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
  bars, prevCloseCents, trades, playerNickname, guest = false,
} = {}) {
  const list = Array.isArray(bars) ? bars : [];
  const filled = Array.isArray(trades) ? trades : [];
  const pattern = classifyIntradayPattern(list);
  const kind = classifyReviewDaoqian(list, prevCloseCents, filled);
  const seed = hashSeed(list, filled);
  const tag = DAOQIAN_TAGS[kind] || DAOQIAN_TAGS["near-miss"];
  const player = resolveReviewPlayerNickname(playerNickname, { guest });
  let copyKey = kind;
  if (kind === "sold-early") {
    const metrics = sessionMetrics(list, prevCloseCents, filled);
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
