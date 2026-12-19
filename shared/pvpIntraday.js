/**
 * 分时对战 — pure rules shared by the API and the client.
 * Spread the 238 minute closes evenly across two minutes of play.
 * Fills, position limits, and 做 T returns reuse shared/intraday.js.
 */
import {
  INTRADAY_BAR_COUNT,
  INTRADAY_MAX_SHARES,
  INTRADAY_TIMES,
  applyTrade,
  barCloseCents,
  createPosition,
  equityCents,
  formatReturnPct,
  intradayReturnPpm,
  intradaySellAdvice,
  settleIntraday,
  startAssetsCents,
} from "./intraday.js";

export const PVP_INTRADAY_MODE = "intraday";
export const PVP_DAILY_MODE = "daily";
export const PVP_INTRADAY_BAR_COUNT = INTRADAY_BAR_COUNT;
export const PVP_INTRADAY_DURATION_MS = 120_000;
export const PVP_INTRADAY_BAR_MS = PVP_INTRADAY_DURATION_MS / PVP_INTRADAY_BAR_COUNT;
export const PVP_INTRADAY_BARS_PER_SECOND = 1000 / PVP_INTRADAY_BAR_MS;
export const PVP_INTRADAY_RESEARCH_MS = 10_000;
export const PVP_INTRADAY_COUNTDOWN_MS = 3_000;
/** Late taps still fill the minute the player saw. Future minutes never do. */
export const PVP_INTRADAY_GRACE_MS = 500;

export function normalizePvpMode(raw) {
  if (raw == null || raw === "" || raw === PVP_DAILY_MODE) return PVP_DAILY_MODE;
  if (raw === PVP_INTRADAY_MODE) return PVP_INTRADAY_MODE;
  return null;
}

export function intradayPlaybackEnd(startedAt, barMs = PVP_INTRADAY_BAR_MS) {
  return Number(startedAt) + PVP_INTRADAY_BAR_COUNT * barMs + PVP_INTRADAY_GRACE_MS;
}

/**
 * Authoritative minute. `phase` is research, then countdown before startedAt, play during the
 * 238 bars plus the grace tail, then closed.
 */
export function intradayClock(now, startedAt, barMs = PVP_INTRADAY_BAR_MS) {
  const start = Number(startedAt);
  if (!Number.isFinite(start)) return { phase: "closed", index: -1, earliest: 0, latest: -1 };
  const elapsed = Number(now) - start;
  if (elapsed < 0) return { phase: elapsed < -PVP_INTRADAY_COUNTDOWN_MS ? "research" : "countdown", index: -1, earliest: 0, latest: -1, elapsed };
  const duration = PVP_INTRADAY_BAR_COUNT * barMs;
  const serverIndex = Math.min(PVP_INTRADAY_BAR_COUNT - 1, Math.floor(elapsed / barMs));
  if (elapsed >= duration + PVP_INTRADAY_GRACE_MS) {
    return { phase: "closed", index: PVP_INTRADAY_BAR_COUNT - 1, earliest: 0, latest: -1, elapsed };
  }
  const earliest = Math.max(0, Math.floor((elapsed - PVP_INTRADAY_GRACE_MS) / barMs));
  const latest = Math.min(PVP_INTRADAY_BAR_COUNT - 1, serverIndex);
  return { phase: "play", index: serverIndex, earliest, latest, elapsed };
}

/**
 * @returns {{ ok: true, index: number } | { ok: false, reason: "early"|"closed"|"future"|"late"|"bad_index" }}
 */
export function acceptableTradeBar(claimed, now, startedAt, barMs = PVP_INTRADAY_BAR_MS) {
  if (!Number.isInteger(claimed) || claimed < 0 || claimed >= PVP_INTRADAY_BAR_COUNT) {
    return { ok: false, reason: "bad_index" };
  }
  const clock = intradayClock(now, startedAt, barMs);
  if (clock.index < 0) return { ok: false, reason: "early" };
  if (clock.phase === "closed") return { ok: false, reason: "closed" };
  if (claimed > clock.latest) return { ok: false, reason: "future" };
  if (claimed < clock.earliest) return { ok: false, reason: "late" };
  return { ok: true, index: claimed };
}

export function revealedBarCount(now, startedAt, barMs = PVP_INTRADAY_BAR_MS) {
  const clock = intradayClock(now, startedAt, barMs);
  if (clock.index < 0) return 0;
  return clock.index + 1;
}

/** Only minutes the clock has reached. Later bars stay on the server. */
export function revealedIntradayBars(bars, now, startedAt) {
  const n = revealedBarCount(now, startedAt);
  return (Array.isArray(bars) ? bars : []).slice(0, n);
}

/**
 * Playback position for the line tip. `revealedCount` is how many minute closes
 * the client is allowed to know. The value stays strictly inside that prefix
 * until the session itself is over, so the chart does not snap into the
 * "whole series settled" geometry while the next minute is still hidden.
 */
export function pvpPlaybackProgress(elapsedMs, revealedCount, barCount = PVP_INTRADAY_BAR_COUNT, barMs = PVP_INTRADAY_BAR_MS) {
  const raw = Math.max(0, Number(elapsedMs) || 0) / barMs;
  const revealed = Math.max(0, Math.min(barCount, revealedCount | 0));
  if (revealed <= 0) return 0;
  if (revealed >= barCount && raw >= barCount) return barCount;
  const cap = revealed - 1e-3;
  return Math.max(0, Math.min(cap, raw));
}

/**
 * Ease the drawn tip toward `target`. Never runs past the target, so a late
 * packet cannot paint a minute that has not been revealed.
 */
export function stepVisualProgress(current, target, dtMs) {
  const cur = Number.isFinite(current) ? current : 0;
  const goal = Number.isFinite(target) ? Math.max(0, target) : 0;
  const dt = Math.max(0, Math.min(64, Number(dtMs) || 0));
  if (!dt) return cur;
  const gap = goal - cur;
  if (Math.abs(gap) < 0.004) return goal;
  if (gap < 0) return cur + gap * Math.min(1, dt / 80);
  // A missed burst keeps the last bar gliding instead of teleporting.
  if (gap > 2) return goal - 0.85;
  const k = 1 - Math.exp(-dt / 70);
  return Math.min(goal, cur + gap * k);
}

/** 分时对战：持仓不到两份就可以再买一份，不看现金够不够。 */
export function intradayBuyAllowed(shares) {
  return Number.isInteger(shares) && shares >= 0 && shares < INTRADAY_MAX_SHARES;
}

export function intradaySellAllowed(shares) {
  return Number.isInteger(shares) && shares > 0;
}

/**
 * Live buttons. `phase` is the server clock (`countdown` / `play` / `closed`).
 * Buy follows shares only: 0 or 1 can buy, 2 cannot.
 */
export function intradayTradeButtons({ status, phase, shares, sending = false } = {}) {
  const open = status === "playing" && phase === "play" && sending !== true;
  const held = Number.isInteger(shares) ? shares : Number(shares);
  const whole = Number.isInteger(held) ? held : null;
  return {
    buy: open && intradayBuyAllowed(whole),
    sell: open && intradaySellAllowed(whole),
  };
}

export function pvpPositionHint(shares) {
  const n = Number.isInteger(shares) ? shares : Number(shares);
  if (n >= INTRADAY_MAX_SHARES) return "每次一整份 · 持仓 2 份 · 已满两份";
  if (!Number.isInteger(n) || n <= 0) return "每次一整份 · 当前空仓 · 可再买 1 份";
  return `每次一整份 · 持仓 ${n} 份 · 可再买 1 份`;
}

function priceAt(bars, index) {
  return barCloseCents(bars, index);
}

/**
 * Replay fills in seq order. Illegal fills are skipped so a bad row cannot
 * invent cash. Drawdown is peak-to-trough of marked equity / opening assets.
 */
export function replayIntradayPosition(prevCloseCents, bars, trades) {
  let pos = createPosition(prevCloseCents);
  const ordered = (Array.isArray(trades) ? trades : [])
    .filter((t) => t && (t.side === "buy" || t.side === "sell") && Number.isInteger(t.index))
    .slice()
    .sort((a, b) => (a.index - b.index) || ((a.seq || 0) - (b.seq || 0)));
  const applied = [];
  const start = startAssetsCents(pos);
  let peak = start;
  let maxDd = 0;
  let cursor = 0;
  const last = Math.max(0, (bars?.length || 1) - 1);
  for (let i = 0; i < (bars?.length || 0); i += 1) {
    const price = priceAt(bars, i);
    while (cursor < ordered.length && ordered[cursor].index === i) {
      const t = ordered[cursor];
      cursor += 1;
      if (!Number.isInteger(price)) continue;
      const next = applyTrade(pos, { side: t.side, priceCents: price, index: i, allowDebt: true });
      if (!next.ok) continue;
      pos = next.pos;
      applied.push({ side: t.side, index: i, priceCents: price, seq: t.seq ?? applied.length + 1 });
    }
    if (!Number.isInteger(price)) continue;
    const eq = equityCents(pos, price);
    if (eq > peak) peak = eq;
    const dd = start > 0 ? (peak - eq) / start : 0;
    if (dd > maxDd) maxDd = dd;
  }
  while (cursor < ordered.length) cursor += 1;
  const close = priceAt(bars, last);
  const settled = settleIntraday(pos, close);
  const buys = applied.filter((t) => t.side === "buy").length;
  const sells = applied.filter((t) => t.side === "sell").length;
  return {
    pos,
    trades: applied,
    ...settled,
    returnPpm: intradayReturnPpm(settled.tReturn),
    mdd: maxDd,
    mddPpm: Math.round(maxDd * 1_000_000),
    buyCount: buys,
    sellCount: sells,
  };
}

/** Live mark at `index` (inclusive), using only trades on or before that minute. */
export function liveIntradayMark(prevCloseCents, bars, trades, index) {
  const end = Math.max(0, Math.min(index, (bars?.length || 1) - 1));
  const slice = (bars || []).slice(0, end + 1);
  const replay = replayIntradayPosition(prevCloseCents, slice, (trades || []).filter((t) => t.index <= end));
  const priceCents = priceAt(slice, end);
  return {
    returnRatio: replay.tReturn,
    returnPpm: replay.returnPpm,
    shares: replay.pos.shares,
    cashCents: replay.pos.cashCents,
    priceCents,
    canBuy: intradayBuyAllowed(replay.pos.shares) && Number.isInteger(priceCents),
    canSell: intradaySellAllowed(replay.pos.shares),
  };
}

export function tradeRejectMessage(reason) {
  if (reason === "full") return "最多同时持有两份";
  if (reason === "cash") return "现金不够按现在的价格再买一整份";
  if (reason === "empty") return "现在没有仓位可卖";
  if (reason === "future") return "还没走到这一分钟";
  if (reason === "late") return "这一分钟已经过去了";
  if (reason === "early") return "倒计时还没结束";
  if (reason === "closed") return "这局已经结束";
  return "这一笔没成交";
}

function avg(closes, index) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i <= index; i += 1) {
    if (!Number.isInteger(closes[i])) continue;
    sum += closes[i];
    n += 1;
  }
  return n ? sum / n : null;
}

/** Enough space between taps that a game stays in a handful of round-trips. */
const BOT_TRADE_CAP = 6;

/**
 * @returns {'buy'|'sell'|null}
 * Cooldown and deviation are in market minutes (one bar). 36 bars is about 18 seconds of playback.
 */
export function decideIntradayBotTrade({
  style = "mean-revert",
  closes,
  index,
  shares,
  priceCents,
  lastTradeIndex = -999,
  entryCents = null,
  tradeCount = 0,
} = {}) {
  if (!Number.isInteger(index) || index < 0) return null;
  if (!Number.isInteger(priceCents) || priceCents <= 0) return null;
  if ((Number(tradeCount) || 0) >= BOT_TRADE_CAP) return null;
  const price = priceCents;
  const held = Number(shares) || 0;
  const gap = index - Number(lastTradeIndex);
  // A second lot is always allowed. Cash may sit a little below the print.

  if (style === "swing") {
    // 波段菠菜机: only a real turning point, then wait most of an hour of market time.
    if (index < 24 || gap < 42) return null;
    const mom = closes[index] - closes[index - 6];
    const prev = closes[index - 1] - closes[index - 7];
    const band = price * 0.003;
    if (prev <= 0 && mom >= band && held < 2) return "buy";
    if (prev >= 0 && mom <= -band && held > 0) return "sell";
    return null;
  }

  if (style === "chase") {
    // 追涨小白条: chase a breakout, cut a real loss. The stop can come sooner than a new chase.
    if (index < 16) return null;
    const stop = held > 0 && Number.isInteger(entryCents) && price <= Math.floor(entryCents * 0.992);
    if (stop && gap >= 12) return "sell";
    if (gap < 40 || index < 8) return null;
    const push = closes[index] - closes[index - 8];
    const band = price * 0.0035;
    if (push >= band && held < 2) return "buy";
    if (push <= -band && held > 1) return "sell";
    if (push <= -band && held === 1 && Number.isInteger(entryCents) && price < entryCents) return "sell";
    return null;
  }

  // 杭州小韭菜: one high sell or low buy versus the running average, then sit.
  if (index < 20 || gap < 40) return null;
  const mean = avg(closes, index);
  if (mean == null) return null;
  if (price >= mean * 1.006 && held >= 1) return "sell";
  if (price <= mean * 0.994 && held < 2) return "buy";
  return null;
}

export function intradayBotStyle(username) {
  if (username === "__pvp_bot_1") return "mean-revert";
  if (username === "__pvp_bot_2") return "swing";
  if (username === "__pvp_bot_3") return "chase";
  return "mean-revert";
}

export function intradayBotNickname(username) {
  if (username === "__pvp_bot_1") return "杭州小韭菜";
  if (username === "__pvp_bot_2") return "波段菠菜机";
  if (username === "__pvp_bot_3") return "追涨小白条";
  return "";
}

function yuan(cents) {
  return Number.isInteger(cents) ? (cents / 100).toFixed(2) : "--";
}

function dayMove(bars, prevCloseCents) {
  const prices = (bars || []).map((row) => (Array.isArray(row) ? row[0] : null)).filter((n) => Number.isInteger(n));
  if (!prices.length || !Number.isInteger(prevCloseCents)) {
    return { open: null, high: null, low: null, close: null, ret: null };
  }
  let high = prices[0];
  let low = prices[0];
  for (const p of prices) {
    if (p > high) high = p;
    if (p < low) low = p;
  }
  const close = prices[prices.length - 1];
  return {
    open: prices[0],
    high,
    low,
    close,
    ret: (close - prevCloseCents) / prevCloseCents,
  };
}

/**
 * Settlement copy: 走势 / 胜负 / 理论最佳. Identity is already public here.
 */
export function intradayReviewCopy({
  name,
  code,
  date,
  bars,
  prevCloseCents,
  meTrades = [],
  outcome = null,
  reason = null,
  meReturn = null,
  oppReturn = null,
  meMdd = null,
  oppMdd = null,
} = {}) {
  const move = dayMove(bars, prevCloseCents);
  const who = name ? `${name}${code ? `（${code}）` : ""}` : "这只股票";
  const when = date ? `${date} ` : "";
  const trend = Number.isInteger(move.open)
    ? `${when}${who}开盘 ${yuan(move.open)}，盘中最高 ${yuan(move.high)}、最低 ${yuan(move.low)}，收在 ${yuan(move.close)}，相对昨收 ${formatReturnPct(move.ret)}。`
    : `${when}${who}的分时已经走完。`;
  const meTxt = formatReturnPct(meReturn);
  const oppTxt = formatReturnPct(oppReturn);
  let verdict;
  if (reason === "forfeit" && outcome === "win") verdict = "对手认输，你赢了。";
  else if (reason === "forfeit" && outcome === "loss") verdict = "你点了认输，这局算你输。";
  else if (reason === "completed_draw" || outcome === "draw") {
    verdict = "两边的做 T 收益和最大回撤都一样，这局是平局，入场韭币退回。";
  } else if (reason === "completed_drawdown" && outcome === "win") {
    verdict = `两边做 T 收益同为 ${meTxt}。你的最大回撤更小，所以你赢了。`;
  } else if (reason === "completed_drawdown" && outcome === "loss") {
    verdict = `两边做 T 收益同为 ${meTxt}。你的最大回撤更大，所以你输了。`;
  } else if (outcome === "win") {
    verdict = `你的做 T 收益 ${meTxt}，对手 ${oppTxt}。你更高，所以你赢了。`;
  } else if (outcome === "loss") {
    verdict = `你的做 T 收益 ${meTxt}，对手 ${oppTxt}。对手更高，所以你输了。`;
  } else {
    verdict = "这局已经结束。";
  }
  if (Number.isFinite(meMdd) && Number.isFinite(oppMdd) && reason === "completed_drawdown") {
    verdict += ` 回撤 ${formatReturnPct(-meMdd)} 对 ${formatReturnPct(-oppMdd)}。`;
  }
  const advice = intradaySellAdvice({
    bars: bars || [],
    prevCloseCents,
    trades: meTrades,
    times: INTRADAY_TIMES,
    allowDebt: true,
  });
  return { trend, verdict, theory: advice.text, plan: advice.plan };
}

export function compareRowBetter(key, me, opp) {
  if (key === "mdd") {
    if (!Number.isFinite(me) || !Number.isFinite(opp) || me === opp) return null;
    return me < opp ? "me" : "opp";
  }
  if (!Number.isFinite(me) || !Number.isFinite(opp) || me === opp) return null;
  return me > opp ? "me" : "opp";
}
