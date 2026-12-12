/**
 * 分时做 T — phone play screen.
 * Reuses the existing header, back bar, progress shell, and buy/sell shells.
 * No 观望, no 快进, no pause. The day always plays out at 4 bars / second.
 */

import {
  INTRADAY_BAR_COUNT,
  INTRADAY_BAR_MS,
  INTRADAY_CREATE_COST,
  INTRADAY_TIMES,
  TRADE_REJECT,
  applyTrade,
  barCloseCents,
  barIndexAt,
  centsToYuan,
  createPosition,
  equityCents,
  formatReturnPct,
  pickIntradaySession,
  intradaySettlementBody,
  playShouldSettle,
  positionHint,
  returnTone,
  settleIntraday,
  startAssetsCents,
} from "../shared/intraday.js";
import { buildIntradayOption } from "./intraday-chart.js";
import { ensureEcharts } from "./echarts-loader.js";
import { parseApiResponse } from "./auth-http.js";
import {
  getAuthState,
  openAuthModal,
  refreshMe,
  showToast,
} from "./auth.js";
import { guestPlayEnabled } from "./guest-play.js";
import { GUEST_AUTH_REASON, START_PLAN, planStart } from "./guest-play-pure.js";
import { Route, activateScreen, deactivateScreen, prepareScreen } from "./screen-router.js";

const INDEX_URL = "/data/intraday/index.json";

let indexPromise = null;
let barCache = new Map();
let busy = false;
let timer = 0;
let play = null;
let chart = null;
let settleChart = null;
let resizeHook = null;

export function prefetchIntradayIndex() {
  if (!indexPromise) {
    indexPromise = fetch(INDEX_URL, { credentials: "same-origin" })
      .then((res) => {
        if (!res.ok) throw new Error("分时数据暂时不可用");
        return res.json();
      })
      .catch((err) => {
        indexPromise = null;
        throw err;
      });
  }
  return indexPromise;
}

function $(id) {
  return document.getElementById(id);
}

function newKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `idt${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
}

async function postSession(key) {
  const auth = getAuthState();
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "Idempotency-Key": key,
  };
  if (auth.csrfToken) headers["X-CSRF-Token"] = auth.csrfToken;
  const res = await fetch("/api/v1/intraday/sessions", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: "{}",
  });
  return parseApiResponse(res);
}

async function loadBars(code) {
  if (barCache.has(code)) return barCache.get(code);
  const res = await fetch(`/data/intraday/b/${encodeURIComponent(code)}.json`, { credentials: "same-origin" });
  if (!res.ok) throw new Error("这只股票的分时暂时读不出来");
  const json = await res.json();
  const days = json.days || {};
  barCache.set(code, days);
  return days;
}

function barsLookValid(bars) {
  if (!Array.isArray(bars) || bars.length !== INTRADAY_BAR_COUNT) return false;
  return bars.every((row) => Array.isArray(row) && Number.isInteger(row[0]) && row[0] > 0 && Number.isInteger(row[1]) && row[1] >= 0);
}

async function chooseRound(index) {
  const used = new Set();
  for (let i = 0; i < 8; i += 1) {
    const session = pickIntradaySession(index, Math.random);
    if (!session) break;
    const key = `${session.code}|${session.date}`;
    if (used.has(key)) continue;
    used.add(key);
    const days = await loadBars(session.code);
    const bars = days[session.date] && days[session.date].bars;
    if (barsLookValid(bars) && days[session.date].prev === session.prevCloseCents) {
      return { session, bars };
    }
  }
  throw new Error("分时数据暂时不可用");
}

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => {
    const v = (cs.getPropertyValue(name) || "").trim();
    return v || fallback;
  };
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  return {
    up: pick("--gain-color", "#e05252"),
    down: pick("--loss-color", "#3db86a"),
    ink: pick("--ink", "#2c2824"),
    mute: pick("--mute", "#8a8074"),
    line: pick("--line", "#e4d8c8"),
    paper: pick("--card", "#f7f1e6"),
    series: dark ? "#8fb4d4" : "#2f6f9f",
  };
}

function paintReturn(el, ratio) {
  if (!el) return;
  const tone = returnTone(ratio);
  el.textContent = formatReturnPct(ratio);
  el.className = `${el.classList.contains("metric-value") ? "metric-value" : "intraday-pnl"} ${tone}`;
}

function liveReturn(state) {
  const price = barCloseCents(state.bars, state.index);
  const start = startAssetsCents(state.pos);
  return (equityCents(state.pos, price) - start) / start;
}

function paintPlay() {
  const state = play;
  if (!state) return;
  const price = barCloseCents(state.bars, state.index);
  const clock = $("intradayClock");
  if (clock) clock.textContent = INTRADAY_TIMES[state.index] || "--";
  paintReturn($("intradayPnl"), liveReturn(state));
  const shares = $("intradayShares");
  if (shares) shares.textContent = `${state.pos.shares} 份`;
  const px = $("intradayPrice");
  if (px) {
    px.textContent = centsToYuan(price);
    const tone = price > state.pos.prevCloseCents ? "positive" : price < state.pos.prevCloseCents ? "negative" : "neutral";
    px.className = `intraday-px-n ${tone}`;
  }
  const bar = $("intradayProgress");
  if (bar) bar.style.width = `${((state.index + 1) / INTRADAY_BAR_COUNT) * 100}%`;
  const hint = $("intradayHint");
  if (hint) hint.textContent = positionHint(state.pos, price);
  if (chart) {
    chart.setOption(buildIntradayOption({
      bars: state.bars,
      index: state.index,
      prevCloseCents: state.pos.prevCloseCents,
      trades: state.pos.trades,
      showNow: true,
      colors: themeColors(),
    }), { notMerge: true, lazyUpdate: true });
  }
}

function stopClock() {
  if (timer) {
    clearInterval(timer);
    timer = 0;
  }
}

function disposeCharts() {
  if (resizeHook) {
    window.removeEventListener("resize", resizeHook);
    resizeHook = null;
  }
  if (chart) {
    chart.dispose();
    chart = null;
  }
  if (settleChart) {
    settleChart.dispose();
    settleChart = null;
  }
}

function showPlayChrome() {
  const screen = $("intradayScreen");
  if (screen) {
    screen.classList.add("is-playing");
    screen.classList.remove("is-settled");
  }
  const playPane = $("intradayPlay");
  const settlePane = $("intradaySettle");
  const playBack = $("intradayPlayBack");
  const settleBack = $("intradaySettleBack");
  if (playPane) playPane.hidden = false;
  if (settlePane) settlePane.hidden = true;
  if (playBack) playBack.hidden = false;
  if (settleBack) settleBack.hidden = true;
}

function showSettleChrome() {
  const screen = $("intradayScreen");
  if (screen) {
    screen.classList.remove("is-playing");
    screen.classList.add("is-settled");
  }
  const playPane = $("intradayPlay");
  const settlePane = $("intradaySettle");
  const playBack = $("intradayPlayBack");
  const settleBack = $("intradaySettleBack");
  if (playPane) playPane.hidden = true;
  if (settlePane) settlePane.hidden = false;
  if (playBack) playBack.hidden = true;
  if (settleBack) settleBack.hidden = false;
}

async function mountChart(el) {
  const echarts = await ensureEcharts();
  const node = $(el);
  if (!node) throw new Error("图表没有挂上");
  return echarts.init(node, null, { renderer: "canvas" });
}

function startClock() {
  stopClock();
  const startedAt = Date.now();
  play.startedAt = startedAt;
  timer = window.setInterval(() => {
    if (!play || play.phase !== "play") return;
    const elapsed = Date.now() - startedAt;
    if (playShouldSettle(elapsed)) {
      stopClock();
      finishPlay();
      return;
    }
    const next = barIndexAt(elapsed);
    if (next !== play.index) {
      play.index = next;
      paintPlay();
    }
  }, INTRADAY_BAR_MS);
}

function reportIntradaySettlement(state, closeCents) {
  try {
    const id = state && state.sessionId;
    if (!id || !Number.isInteger(closeCents)) return;
    const auth = getAuthState();
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (auth.csrfToken) headers["X-CSRF-Token"] = auth.csrfToken;
    const body = JSON.stringify(intradaySettlementBody({
      stockCode: state.session.code,
      tradeDate: state.session.date,
      prevCloseCents: state.pos.prevCloseCents,
      closeCents,
      trades: state.pos.trades,
    }));
    fetch(`/api/v1/intraday/sessions/${encodeURIComponent(id)}/settlement`, {
      method: "POST",
      credentials: "same-origin",
      headers,
      body,
      keepalive: true,
    }).catch(() => {});
  } catch { /* 上报失败不影响结算页 */ }
}

async function beginRound(round, sessionId) {
  disposeCharts();
  play = {
    phase: "play",
    session: round.session,
    bars: round.bars,
    index: 0,
    pos: createPosition(round.session.prevCloseCents),
    sessionId: sessionId || null,
  };
  prepareScreen(Route.INTRADAY);
  activateScreen(Route.INTRADAY);
  showPlayChrome();
  try { window.scrollTo(0, 0); } catch { /* ignore */ }
  chart = await mountChart("intradayChart");
  resizeHook = () => {
    if (chart) chart.resize();
    if (settleChart) settleChart.resize();
  };
  window.addEventListener("resize", resizeHook);
  paintPlay();
  requestAnimationFrame(() => { if (chart) chart.resize(); });
  startClock();
}

function paintCard(cardId, valueId, ratio) {
  const card = $(cardId);
  const value = $(valueId);
  const tone = returnTone(ratio);
  if (card) card.className = `metric-card pnl-card ${tone}`;
  if (value) {
    value.textContent = formatReturnPct(ratio);
    value.className = `metric-value ${tone}`;
  }
}

async function finishPlay() {
  if (!play || play.phase === "settled") return;
  play.phase = "settled";
  stopClock();
  const close = barCloseCents(play.bars, INTRADAY_BAR_COUNT - 1);
  const result = settleIntraday(play.pos, close);
  reportIntradaySettlement(play, close);
  const session = play.session;
  showSettleChrome();
  const name = $("intradayRevealName");
  const date = $("intradayRevealDate");
  if (name) name.textContent = `${session.name}（${session.code}）`;
  if (date) date.textContent = session.date;
  paintCard("intradayTCard", "intradayTReturn", result.tReturn);
  paintCard("intradayHoldCard", "intradayHoldReturn", result.holdReturn);
  paintCard("intradayAlphaCard", "intradayAlphaReturn", result.alpha);
  if (chart) {
    chart.dispose();
    chart = null;
  }
  settleChart = await mountChart("intradaySettleChart");
  settleChart.setOption(buildIntradayOption({
    bars: play.bars,
    index: INTRADAY_BAR_COUNT - 1,
    prevCloseCents: play.pos.prevCloseCents,
    trades: play.pos.trades,
    showNow: false,
    colors: themeColors(),
  }), { notMerge: true });
  requestAnimationFrame(() => { if (settleChart) settleChart.resize(); });
  try { window.scrollTo(0, 0); } catch { /* ignore */ }
}

function onTrade(side) {
  if (!play || play.phase !== "play") return;
  const price = barCloseCents(play.bars, play.index);
  const next = applyTrade(play.pos, { side, priceCents: price, index: play.index });
  if (!next.ok) {
    showToast(TRADE_REJECT[next.reason] || "这一笔做不了", "error");
    return;
  }
  play.pos = next.pos;
  paintPlay();
}

export function leaveIntraday() {
  stopClock();
  disposeCharts();
  play = null;
  busy = false;
  deactivateScreen(Route.INTRADAY);
  const screen = $("intradayScreen");
  if (screen) {
    screen.classList.remove("is-playing", "is-settled");
  }
}

function explain(err) {
  const code = err && err.code;
  if (code === "INSUFFICIENT_FUNDS") {
    showToast(err.message || "韭币不足，无法创建云端对局", "error");
    return;
  }
  if (code === "UNAUTHORIZED" || (err && err.status === 401)) {
    openAuthModal("login");
    return;
  }
  if (code === "GUEST_RESTRICTED") {
    openAuthModal("register", { reason: GUEST_AUTH_REASON.FEATURE });
    return;
  }
  showToast((err && err.message) || "开局失败，请稍后再试", "error");
}

export async function startIntradayGame() {
  if (busy) return;
  busy = true;
  try {
    let auth = getAuthState();
    if (!auth.ready || auth.status === "refreshing" || auth.status === "unknown") {
      try { auth = await refreshMe(); } catch { /* settled in refreshMe */ }
    }
    const enabled = await guestPlayEnabled();
    const plan = planStart({ kind: "intraday", enabled, status: auth.status, guest: auth.guest });
    if (plan === START_PLAN.LOGIN) {
      openAuthModal("login");
      return;
    }
    if (plan === START_PLAN.REGISTER_LIMIT) {
      openAuthModal("register", { reason: GUEST_AUTH_REASON.LIMIT });
      return;
    }
    if (plan === START_PLAN.REGISTER_FEATURE || plan === START_PLAN.GUEST_PLAY) {
      openAuthModal("register", { reason: GUEST_AUTH_REASON.FEATURE });
      return;
    }
    const balance = auth.user && auth.user.jiuCoinBalance;
    if (balance != null && Number(balance) < INTRADAY_CREATE_COST) {
      showToast("韭币不足，无法创建云端对局", "error");
      return;
    }
    showToast("正在开局…", "info");
    await ensureEcharts();
    const index = await prefetchIntradayIndex();
    const round = await chooseRound(index);
    const opened = await postSession(newKey());
    const sessionId = opened && opened.data ? opened.data.sessionId : null;
    try { await refreshMe(); } catch { /* the round still starts; the chip catches up */ }
    await beginRound(round, sessionId);
  } catch (err) {
    explain(err);
  } finally {
    if (!play || play.phase !== "play") busy = false;
    else busy = false;
  }
}

export function initIntraday() {
  window.startIntradayGame = startIntradayGame;
  window.leaveIntraday = leaveIntraday;
  const buy = $("intradayBuyBtn");
  const sell = $("intradaySellBtn");
  const again = $("intradayAgain");
  const back = $("intradayBackModes");
  if (buy) buy.addEventListener("click", () => onTrade("buy"));
  if (sell) sell.addEventListener("click", () => onTrade("sell"));
  const hintToggle = $("intradayHintToggle");
  if (hintToggle) {
    hintToggle.addEventListener("click", () => {
      const screen = $("intradayScreen");
      const open = !(screen && screen.classList.contains("is-hints-open"));
      if (screen) screen.classList.toggle("is-hints-open", open);
      hintToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  if (again) again.addEventListener("click", () => { busy = false; startIntradayGame(); });
  if (back) {
    back.addEventListener("click", () => {
      leaveIntraday();
      if (typeof window.showPlayModes === "function") window.showPlayModes();
    });
  }
}
