import { duelHud, quote } from "../trade-focus.js";
/**
 * Live 分时对战 room. The chart only draws minutes the server has revealed.
 * Opponent trades stay hidden; the top bar shows their return only.
 *
 * The line tip eases between minute closes on requestAnimationFrame. A frame
 * only patches series data — the axes and series styles stay mounted.
 */
import { premarketMarkup } from "./premarket.js";
import { ensureEcharts } from "../echarts-loader.js";
import { syncTradeCtl } from "../controls.js";
import { buildIntradayOption, intradaySeriesPatch, PVP_CHART_LAYOUT } from "../intraday-chart.js";
import {
  INTRADAY_BAR_COUNT,
  INTRADAY_TIMES,
  formatReturnPct,
  returnTone,
} from "../../shared/intraday.js";
import {
  PVP_INTRADAY_BAR_MS,
  PVP_INTRADAY_COUNTDOWN_MS,
  intradayTradeButtons,
  pvpPlaybackProgress,
  stepVisualProgress,
} from "../../shared/pvpIntraday.js";
import { actionKey, pvpFetch } from "./transport.js";
import { setPvpAvatar } from "./bot-art.js";

const PAINT_MS = 32;

let researchMatch = "";
let reviewing = false;
let chart = null;
let chartMatch = "";
let structureKey = "";
let tradeN = 0;
let sending = false;
let tradeError = null;
let liveView = null;
let liveFetchedAt = 0;
let visualProgress = 0;
let visualMatch = "";
let rafId = 0;
let lastPaint = 0;
let resizeObserver = null;
let cachedColors = null;
let cachedTheme = "";

function themeColors() {
  const theme = document.documentElement.getAttribute("data-theme") || "";
  if (cachedColors && cachedTheme === theme) return cachedColors;
  cachedTheme = theme;
  const cs = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => (cs.getPropertyValue(name) || "").trim() || fallback;
  const dark = theme === "dark";
  cachedColors = {
    up: pick("--gain-color", "#e05252"),
    down: pick("--loss-color", "#3db86a"),
    ink: pick("--ink", "#2c2824"),
    mute: pick("--mute", "#8a8074"),
    line: pick("--line", "#e4d8c8"),
    paper: pick("--card", "#f7f1e6"),
    series: dark ? "#8fb4d4" : "#2f6f9f",
    accent: pick("--terra", "#a24b2d"),
    split: dark ? "rgba(232, 214, 186, 0.08)" : "rgba(90, 74, 58, 0.07)",
  };
  return cachedColors;
}

function serverNow(view, fetchedAt) {
  const base = Number(view?.serverNow);
  if (!Number.isFinite(base)) return Date.now();
  return base + Math.max(0, Date.now() - (fetchedAt || Date.now()));
}

function paintReturn(id, ratio) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = formatReturnPct(ratio);
  node.classList.remove("positive", "negative", "neutral");
  node.classList.add(returnTone(ratio));
}

function paintFaces(view) {
  const me = document.getElementById("pvpSeatMeAvatar");
  const opp = document.getElementById("pvpSeatOppAvatar");
  if (me) setPvpAvatar(me, view?.me || { avatarId: 1 }, { size: 48 });
  if (opp) setPvpAvatar(opp, view?.opponent || { avatarId: 1 }, { size: 48 });
  const meName = document.getElementById("pvpSeatMeName");
  const oppName = document.getElementById("pvpSeatOppName");
  if (meName) meName.textContent = view?.me?.nickname || "我";
  if (oppName) oppName.textContent = view?.opponent?.nickname || "对手";
}

function disposeChart() {
  try { chart?.dispose(); } catch { /* ignore */ }
  chart = null;
  chartMatch = "";
  structureKey = "";
}

export function stopIntradayRoom() {
  reviewing = false;
  researchMatch = "";
  document.getElementById("pvpResearch")?.replaceChildren();
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  liveView = null;
  lastPaint = 0;
  visualMatch = "";
  visualProgress = 0;
  try { resizeObserver?.disconnect(); } catch { /* ignore */ }
  resizeObserver = null;
  disposeChart();
  sending = false;
  tradeError = null;
}

function knownBars(view) {
  const bars = view?.market?.bars;
  return Array.isArray(bars) ? bars : [];
}

function targetProgress(view, fetchedAt) {
  const bars = knownBars(view);
  const start = Number(view?.startedAt);
  if (!Number.isFinite(start) || !bars.length) return 0;
  const elapsed = serverNow(view, fetchedAt) - start;
  return pvpPlaybackProgress(
    elapsed,
    bars.length,
    INTRADAY_BAR_COUNT,
    Number(view?.barMs) || PVP_INTRADAY_BAR_MS,
  );
}

function watchChartBox(node) {
  if (!node || resizeObserver || typeof ResizeObserver !== "function") return;
  resizeObserver = new ResizeObserver(() => {
    try { chart?.resize(); } catch { /* ignore */ }
  });
  resizeObserver.observe(node);
}

function chartInput(view, progress) {
  return {
    bars: knownBars(view),
    axisCount: INTRADAY_BAR_COUNT,
    prevCloseCents: view?.market?.prevCloseCents,
    progress,
    trades: view?.me?.trades || [],
    showNow: true,
    showPrevClose: true,
    zeroBaseline: true,
    indicator: document.getElementById("pvpIdIndicator")?.value || "",
    colors: themeColors(),
    ...PVP_CHART_LAYOUT,
  };
}

function paintChartNow() {
  const view = liveView;
  if (!view || !chart) return;
  const bars = knownBars(view);
  const prev = view?.market?.prevCloseCents;
  if (!Number.isInteger(prev) || prev <= 0) return;
  if (!bars.length && structureKey === `pre:${view.matchId}`) return;
  const input = chartInput(view, visualProgress);
  const option = buildIntradayOption(input);
  const key = !bars.length ? `pre:${view.matchId}` : `${view.matchId}|${option.series.length}|${input.indicator}`;
  if (key !== structureKey) {
    chart.setOption(option, { replaceMerge: ["series"], lazyUpdate: false });
    structureKey = key;
    try { chart.resize(); } catch { /* ignore */ }
    return;
  }
  chart.setOption(intradaySeriesPatch(option), { lazyUpdate: false });
}

let chartLoading = null;

function ensureChart(view) {
  const node = document.getElementById("pvpIdChart");
  if (!node || !view) return Promise.resolve(null);
  if (chart && chartMatch === view.matchId) return Promise.resolve(chart);
  if (chartLoading) return chartLoading;
  chartLoading = ensureEcharts().then((echarts) => {
    if (!liveView || liveView.matchId !== view.matchId) return null;
    disposeChart();
    chartMatch = view.matchId;
    structureKey = "";
    chart = echarts.init(node, null, { renderer: "canvas", useDirtyRect: true });
    watchChartBox(node);
    return chart;
  }).finally(() => { chartLoading = null; });
  return chartLoading;
}

function ensureLoop() {
  if (rafId) return;
  const tick = (now) => {
    rafId = requestAnimationFrame(tick);
    const view = liveView;
    if (!view || view.mode !== "intraday" || view.status !== "playing") return;
    if (!chart || chartMatch !== view.matchId) {
      ensureChart(view).then(() => paintChartNow()).catch(() => {});
      return;
    }
    if (visualMatch !== view.matchId) {
      visualMatch = view.matchId;
      visualProgress = targetProgress(view, liveFetchedAt);
      structureKey = "";
      lastPaint = now;
      paintChartNow();
      return;
    }
    if (lastPaint && now - lastPaint < PAINT_MS) return;
    const dt = lastPaint ? now - lastPaint : PAINT_MS;
    lastPaint = now;
    visualProgress = stepVisualProgress(visualProgress, targetProgress(view, liveFetchedAt), dt);
    paintChartNow();
  };
  rafId = requestAnimationFrame(tick);
}

function paintButton(el, disabled) {
  if (!el) return;
  const want = disabled ? "disabled" : "default";
  if (el.dataset.state === "press" && !disabled) return;
  if (el.disabled === disabled && el.dataset.state === want) return;
  syncTradeCtl(el, { disabled });
}

function paintChrome(view, fetchedAt) {
  paintFaces(view);
  paintReturn("pvpIdOppReturn", view?.opponent?.returnRatio ?? 0);
  const mine = document.getElementById("pvpIdMine");
  if (mine) {
    mine.textContent = `我 ${formatReturnPct(view?.me?.returnRatio ?? 0)}`;
    mine.classList.remove("positive", "negative", "neutral");
    mine.classList.add(returnTone(view?.me?.returnRatio ?? 0));
  }
  const now = serverNow(view, fetchedAt);
  const start = Number(view?.startedAt);
  const clock = document.getElementById("pvpIdClock");
  const countdown = document.getElementById("pvpIdCountdown");
  const buy = document.getElementById("pvpIdBuy");
  const sell = document.getElementById("pvpIdSell");
  const hint = document.getElementById("pvpIdHint");
  const elapsed = Number.isFinite(start) ? now - start : -1;
  const screen = document.getElementById("pvpRoomScreen");
  screen?.classList.toggle("tf-pre", elapsed < 0);

  const shares = Number(view?.me?.shares);
  const position = document.getElementById("pvpIdPosition");
  const held = document.getElementById("pvpIdHeld");
  const valid = Number.isInteger(shares) && shares >= 0 && shares <= 2;
  if (position) position.dataset.held = valid ? String(shares) : "";
  if (held) held.textContent = valid ? `持仓 ${shares} / 2 份` : "同步持仓中";
  const preview = document.getElementById("pvpResearch");
  const toggle = document.getElementById("pvpYesterday");
  const countdownMs = Number(view.countdownMs) || PVP_INTRADAY_COUNTDOWN_MS;
  if (preview && researchMatch !== view.matchId) {
    reviewing = false;
    preview.innerHTML = premarketMarkup(view.research);
    if (preview.childElementCount) researchMatch = view.matchId;
  }
  const studying = elapsed < -countdownMs;
  if (preview) preview.hidden = !(studying || reviewing) || !preview.childElementCount;
  if (toggle) {
    toggle.hidden = elapsed < 0 || !preview?.childElementCount;
    toggle.textContent = reviewing ? "返回" : "昨日";
    toggle.setAttribute("aria-pressed", String(reviewing));
  }
  if (studying) {
    if (countdown) countdown.hidden = true;
    const seconds = Math.ceil((-elapsed - countdownMs) / 1000);
    if (clock) clock.textContent = `盘前研判 · ${seconds} 秒`;
    if (hint) hint.textContent = "研判结束后倒计时 3 秒开盘";
    paintButton(buy, true);
    paintButton(sell, true);
    return;
  }
  if (elapsed < 0) {
    const left = Math.max(1, Math.ceil(-elapsed / 1000));
    const prev = view.market?.prevCloseCents;
    if (clock) clock.textContent = prev ? `昨收 ${(prev / 100).toFixed(2)}` : "即将开始";
    if (countdown) {
      countdown.hidden = false;
      if (countdown.dataset.left !== String(left)) {
        countdown.dataset.left = String(left);
        const digit = countdown.querySelector("strong");
        digit.textContent = String(left);
        digit.getAnimations?.().forEach(animation => animation.cancel());
        digit.animate?.(
          [{ transform: "scale(1.45) rotate(-9deg)", opacity: 0.4 }, { transform: "scale(.9)", offset: .65 }, { transform: "scale(1)" }],
          { duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 290, easing: "ease-out" },
        );
        const lamps = countdown.querySelectorAll("i");
        lamps.forEach((lamp, i) => lamp.classList.toggle("on", i <= lamps.length - left));
      }
    }
    paintButton(buy, true);
    paintButton(sell, true);
    if (hint) hint.textContent = "两边同时开跑";
    return;
  }
  if (countdown) countdown.hidden = true;
  const index = Math.min(
    (knownBars(view).length || 1) - 1,
    Math.max(0, Math.floor(elapsed / (Number(view?.barMs) || PVP_INTRADAY_BAR_MS))),
  );
  const time = INTRADAY_TIMES[index] || "";
  const duration = INTRADAY_BAR_COUNT * (Number(view.barMs) || PVP_INTRADAY_BAR_MS);
  const remain = Math.max(0, Math.ceil((duration - elapsed) / 1000));
  if (clock) clock.textContent = `${time} · 剩余 ${remain} 秒`;
  duelHud(view, Number.isFinite(view.me?.returnRatio) ? view.me.returnRatio * 100 : null,
    Number.isFinite(view.opponent?.returnRatio) ? view.opponent.returnRatio * 100 : null, time, remain, remain * 1000 / duration);
  const cents = knownBars(view)[index]?.[0], prev = view.market?.prevCloseCents;
  quote(document.querySelector("#pvpIntradayPanel .tf-price"), cents ? cents / 100 : null, cents && prev ? (cents / prev - 1) * 100 : null);
  const flags = intradayTradeButtons({
    status: view?.status,
    phase: view?.phase === "play" ? "play" : "closed",
    shares,
    sending,
  });
  paintButton(buy, !flags.buy);
  paintButton(sell, !flags.sell);
  const note = reviewing ? "回看昨日 · 计时继续" : tradeError?.until > Date.now() ? tradeError.text : sending ? "成交确认中…" : !valid || view.phase !== "play" ? "等待行情"
    : ["空仓 · 可买入", "可买可卖 · 每次一份", "满仓 · 可卖出"][shares];
  if (hint && hint.textContent !== note) hint.textContent = note;
}

export function syncIntradayRoom(view, fetchedAt) {
  liveView = view;
  liveFetchedAt = fetchedAt || Date.now();
  paintChrome(view, liveFetchedAt);
  ensureLoop();
}

export function tickIntradayRoom(view, fetchedAt) {
  if (!view || view.mode !== "intraday" || view.status !== "playing") return;
  liveView = view;
  liveFetchedAt = fetchedAt || Date.now();
  paintChrome(view, liveFetchedAt);
  ensureLoop();
}

export function onIntradayLive(msg, view, fetchedAtRef) {
  if (!view || msg?.matchId !== view.matchId) return view;
  const prevBars = view.market?.bars || [];
  const incoming = Array.isArray(msg.bars) ? msg.bars : null;
  const bars = incoming && incoming.length >= prevBars.length ? incoming : prevBars;
  const prevIndex = Number.isInteger(view.barIndex) ? view.barIndex : -1;
  const nextIndex = Number.isInteger(msg.barIndex) && msg.barIndex >= prevIndex ? msg.barIndex : prevIndex;
  const next = {
    ...view,
    serverNow: msg.serverNow ?? view.serverNow,
    startedAt: msg.startedAt ?? view.startedAt,
    barIndex: nextIndex,
    phase: msg.phase || view.phase,
    revision: msg.revision ?? view.revision,
    market: {
      prevCloseCents: msg.prevCloseCents ?? view.market?.prevCloseCents,
      bars,
    },
    me: {
      ...view.me,
      returnRatio: msg.myReturn ?? view.me?.returnRatio,
      shares: Number.isInteger(msg.shares) ? msg.shares : view.me?.shares,
      cashCents: Number.isInteger(msg.cashCents) ? msg.cashCents : view.me?.cashCents,
      canBuy: typeof msg.canBuy === "boolean" ? msg.canBuy : view.me?.canBuy,
      canSell: typeof msg.canSell === "boolean" ? msg.canSell : view.me?.canSell,
    },
    opponent: {
      ...view.opponent,
      returnRatio: msg.opponentReturn ?? view.opponent?.returnRatio,
    },
  };
  if (fetchedAtRef) fetchedAtRef.current = Date.now();
  return next;
}

let wired = false;

export function wireIntradayRoom(getView, setView, refresh) {
  if (wired) return;
  wired = true;
  const buy = document.getElementById("pvpIdBuy");
  const sell = document.getElementById("pvpIdSell");
  const indicator = document.getElementById("pvpIdIndicator");
  document.getElementById("pvpYesterday")?.addEventListener("click", () => {
    if (!liveView || liveView.phase !== "play") return;
    reviewing = !reviewing;
    paintChrome(liveView, liveFetchedAt);
  });
  buy?.addEventListener("click", () => { submit("buy", getView, setView, refresh).catch(() => {}); });
  sell?.addEventListener("click", () => { submit("sell", getView, setView, refresh).catch(() => {}); });
  indicator?.addEventListener("change", () => {
    structureKey = "";
    cachedColors = null;
    paintChartNow();
  });
  window.addEventListener("resize", () => {
    try { chart?.resize(); } catch { /* ignore */ }
  });
}

async function submit(side, getView, setView, refresh) {
  const view = getView();
  if (!view || sending || view.status !== "playing" || view.phase !== "play") return;
  const shares = Number(view?.me?.shares);
  const flags = intradayTradeButtons({ status: view.status, phase: view.phase, shares, sending: false });
  if (side === "buy" && !flags.buy) return;
  if (side === "sell" && !flags.sell) return;
  const index = Number.isInteger(view.barIndex) ? view.barIndex : null;
  if (index == null || index < 0) return;
  tradeError = null;
  sending = true;
  paintChrome(view, Date.now());
  const key = actionKey(view.matchId, `intra-${Date.now()}-${tradeN += 1}`);
  try {
    const { data } = await pvpFetch(`/pvp/matches/${encodeURIComponent(view.matchId)}/trades`, {
      method: "POST",
      body: { side, barIndex: index },
      idempotencyKey: key,
    });
    const current = getView();
    if (current?.matchId === view.matchId && data?.accepted) {
      const trades = (current.me?.trades || []).concat([{
        side: data.side,
        index: data.barIndex,
        priceCents: data.priceCents,
      }]);
      setView({
        ...current,
        revision: data.revision ?? current.revision,
        me: {
          ...current.me,
          trades,
          shares: data.shares,
          cashCents: data.cashCents,
          returnRatio: data.returnRatio,
          canBuy: data.canBuy,
          canSell: data.canSell,
        },
      });
      liveView = getView();
      structureKey = "";
    }
  } catch (err) {
    if (getView()?.matchId !== view.matchId) return;
    tradeError = { text: err.message || "这一笔没成交", until: Date.now() + 2000 };
    refresh?.().catch(() => {});
  } finally {
    sending = false;
    const latest = getView();
    if (latest) {
      liveView = latest;
      paintChrome(latest, Date.now());
    }
  }
}
