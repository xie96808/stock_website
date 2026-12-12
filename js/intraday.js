/**
 * 韭币局（分时）— phone play screen.
 * Reuses the existing header, back bar, progress shell, and buy/sell shells.
 * No 观望, no 快进, no pause. The day plays at 8 bars / second, and the line
 * moves between minute closes. A fill is still that minute's close.
 */

import {
  INTRADAY_BAR_COUNT,
  INTRADAY_GRADE_SCALE_NOTE,
  INTRADAY_TIMES,
  TRADE_REJECT,
  applyTrade,
  barCloseCents,
  calcIntradayGrade,
  centsToYuan,
  createPosition,
  equityCents,
  formatReturnPct,
  intradaySellAdvice,
  playbackFrame,
  playShouldSettle,
  positionHint,
  returnTone,
  settleIntraday,
  startAssetsCents,
} from "../shared/intraday.js";
import { STAKE_MAX, STAKE_MIN, STAKE_PRESETS, clampStake, isValidStake } from "../shared/stake.js";
import { INTRADAY_INDICATOR_NOTES } from "./intraday-indicators.js";
import { buildIntradayOption } from "./intraday-chart.js";
import { ensureEcharts } from "./echarts-loader.js";
import { parseApiResponse } from "./auth-http.js";
import { stakeResultView } from "./coin-stake-pure.js";
import { showCoinGain } from "./coin-gain.js";
import { closeCtlSheet, openCtlSheet } from "./controls.js";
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
const STAKE_KEY = "stockgame.intradayStake";
const PAINT_MS = 32;

let indexPromise = null;
let barCache = new Map();
let busy = false;
let rafId = 0;
let play = null;
let chart = null;
let settleChart = null;
let resizeHook = null;
let indicator = "";
let stakePick = 50;

function barsLookValid(bars) {
  if (!Array.isArray(bars) || bars.length !== INTRADAY_BAR_COUNT) return false;
  return bars.every((row) => Array.isArray(row) && Number.isInteger(row[0]) && row[0] > 0 && Number.isInteger(row[1]) && row[1] >= 0);
}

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

function authHeaders(json) {
  const auth = getAuthState();
  const headers = { Accept: "application/json" };
  if (json) headers["Content-Type"] = "application/json";
  if (auth.csrfToken) headers["X-CSRF-Token"] = auth.csrfToken;
  return headers;
}

async function postSession(key, stake) {
  const headers = authHeaders(true);
  headers["Idempotency-Key"] = key;
  const res = await fetch("/api/v1/intraday/sessions", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: JSON.stringify({ stake }),
  });
  return parseApiResponse(res);
}

async function postSettle(id, trades) {
  const res = await fetch(`/api/v1/intraday/sessions/${encodeURIComponent(id)}/settle`, {
    method: "POST",
    credentials: "same-origin",
    headers: authHeaders(true),
    body: JSON.stringify({ trades: trades.map((t) => ({ side: t.side, index: t.index })) }),
  });
  return parseApiResponse(res);
}

function postForfeit(id) {
  if (!id) return Promise.resolve();
  return fetch(`/api/v1/intraday/sessions/${encodeURIComponent(id)}/forfeit`, {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
    headers: authHeaders(true),
    body: "{}",
  }).catch(() => {});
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
    accent: pick("--terra", "#a24b2d"),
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

function chartInput(state, showNow) {
  return {
    bars: state.bars,
    index: state.index,
    progress: showNow ? state.progress : INTRADAY_BAR_COUNT,
    prevCloseCents: state.pos.prevCloseCents,
    trades: state.pos.trades,
    showNow,
    indicator,
    colors: themeColors(),
  };
}

function paintPlay() {
  const state = play;
  if (!state || !state.bars) return;
  syncIndicatorChrome();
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
  if (bar) {
    const p = Math.max(0, Math.min(INTRADAY_BAR_COUNT, state.progress || 0));
    bar.style.width = `${(p / INTRADAY_BAR_COUNT) * 100}%`;
  }
  const hint = $("intradayHint");
  if (hint) hint.textContent = positionHint(state.pos, price);
  if (chart) {
    chart.setOption(buildIntradayOption(chartInput(state, true)), { notMerge: true, lazyUpdate: false });
  }
}

function stopClock() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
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
  const startedAt = performance.now();
  play.startedAt = startedAt;
  let lastPaint = 0;
  const tick = (now) => {
    if (!play || play.phase !== "play") return;
    const elapsed = now - startedAt;
    if (playShouldSettle(elapsed)) {
      stopClock();
      finishPlay();
      return;
    }
    const frame = playbackFrame(elapsed);
    play.index = frame.index;
    play.progress = frame.progress;
    if (now - lastPaint >= PAINT_MS) {
      lastPaint = now;
      paintPlay();
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

async function beginRound(round) {
  disposeCharts();
  play = {
    phase: "play",
    sessionId: round.id,
    stake: round.stake,
    session: {
      code: round.code,
      date: round.date,
      prevCloseCents: round.prevCloseCents,
    },
    bars: round.bars,
    index: 0,
    progress: 0,
    pos: createPosition(round.prevCloseCents),
    money: null,
    settleError: "",
  };
  prepareScreen(Route.INTRADAY);
  activateScreen(Route.INTRADAY);
  showPlayChrome();
  try { window.scrollTo(0, 0); } catch { /* ignore */ }
  import("./home-ia.js").then((m) => m.hidePlayModesPanel()).catch(() => {});
  const sheet = $("intradayStakeSheet");
  if (sheet && !sheet.hidden) closeCtlSheet(sheet);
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

function paintGrade(tReturn) {
  const grade = calcIntradayGrade(tReturn);
  const medal = $("intradayGradeMedal");
  if (medal) medal.className = `grade-medal ${grade.cls}`;
  const letter = $("intradayGradeLetter");
  if (letter) letter.textContent = grade.letter;
  const title = $("intradayGradeTitle");
  if (title) title.textContent = grade.title;
  const verdict = $("intradayGradeVerdict");
  if (verdict) verdict.textContent = grade.verdict;
  const scale = $("intradayGradeScale");
  if (scale) scale.textContent = INTRADAY_GRADE_SCALE_NOTE;
}

function paintCoins() {
  const box = $("intradayCoin");
  const msg = $("intradayCoinMsg");
  const retry = $("intradaySettleRetry");
  if (!play) return;
  if (play.settleError) {
    if (box) box.hidden = true;
    if (msg) {
      msg.hidden = false;
      msg.textContent = play.settleError;
    }
    if (retry) retry.hidden = false;
    return;
  }
  if (retry) retry.hidden = true;
  if (msg) msg.hidden = true;
  const money = play.money;
  const view = money ? stakeResultView({
    amount: money.stake,
    status: "settled",
    profit: money.profit,
    fee: money.fee,
    payout: money.payout,
    net: money.net,
    returnPpm: money.returnPpm,
  }) : null;
  if (!box || !view) {
    if (box) box.hidden = true;
    return;
  }
  box.hidden = false;
  const rows = view.rows.map((r) => (
    `<div class="intraday-coin-row${r.tone ? ` is-${r.tone}` : ""}"><span>${r.label}</span><b>${r.value}</b></div>`
  )).join("");
  box.innerHTML = `<div class="intraday-coin-head">${view.headline}</div>${rows}`;
}

function paintSettleChart() {
  if (!play || !settleChart) return;
  settleChart.setOption(buildIntradayOption(chartInput(play, false)), { notMerge: true });
}

async function revealName() {
  const money = play && play.money;
  if (money && money.name) return `${money.name}（${money.code || play.session.code}）`;
  try {
    const index = await prefetchIntradayIndex();
    const name = index && index.names && index.names[play.session.code];
    return `${name || play.session.code}（${play.session.code}）`;
  } catch {
    return play.session.code;
  }
}

async function paintSettlement() {
  if (!play) return;
  const close = barCloseCents(play.bars, INTRADAY_BAR_COUNT - 1);
  const local = settleIntraday(play.pos, close);
  const result = play.money && Number.isFinite(play.money.tReturn) ? play.money : local;
  showSettleChrome();
  const name = $("intradayRevealName");
  const date = $("intradayRevealDate");
  if (name) name.textContent = await revealName();
  if (date) date.textContent = (play.money && play.money.date) || play.session.date;
  paintGrade(result.tReturn);
  paintCard("intradayTCard", "intradayTReturn", result.tReturn);
  paintCard("intradayHoldCard", "intradayHoldReturn", result.holdReturn);
  paintCard("intradayAlphaCard", "intradayAlphaReturn", result.alpha);
  paintCoins();
  const suggest = $("intradaySuggest");
  if (suggest) {
    suggest.textContent = intradaySellAdvice({
      bars: play.bars,
      prevCloseCents: play.pos.prevCloseCents,
      trades: play.pos.trades,
    }).text;
  }
  syncIndicatorChrome();
  if (chart) {
    chart.dispose();
    chart = null;
  }
  if (!settleChart) settleChart = await mountChart("intradaySettleChart");
  paintSettleChart();
  requestAnimationFrame(() => { if (settleChart) settleChart.resize(); });
}

async function requestSettle() {
  if (!play || !play.sessionId) return;
  try {
    const res = await postSettle(play.sessionId, play.pos.trades);
    play.money = res.data;
    play.settleError = "";
    if (res.data && res.data.net > 0) {
      try {
        showCoinGain({
          amount: res.data.net,
          source: "stake",
          sub: "韭币局（分时）盈利 · 本金已退回",
          balance: res.data.balance,
          key: `intraday:${play.sessionId}`,
        });
      } catch { /* the settlement card still shows the coins */ }
    }
    try { await refreshMe(); } catch { /* chip catches up */ }
  } catch (err) {
    play.settleError = (err && err.message) || "韭币结算没有完成";
  }
}

async function finishPlay() {
  if (!play || play.phase === "settled" || play.phase === "settling") return;
  play.phase = "settling";
  play.progress = INTRADAY_BAR_COUNT;
  play.index = INTRADAY_BAR_COUNT - 1;
  stopClock();
  await requestSettle();
  if (!play) return;
  play.phase = "settled";
  await paintSettlement();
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
  const forfeiting = play && play.phase === "play" ? play.sessionId : null;
  stopClock();
  disposeCharts();
  play = null;
  busy = false;
  if (forfeiting) void postForfeit(forfeiting);
  deactivateScreen(Route.INTRADAY);
  const screen = $("intradayScreen");
  if (screen) screen.classList.remove("is-playing", "is-settled");
}

function explain(err) {
  const code = err && err.code;
  if (code === "INSUFFICIENT_FUNDS") {
    showToast(err.message || "韭币不足，无法投入这么多", "error");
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

async function ensurePlayer() {
  let auth = getAuthState();
  if (!auth.ready || auth.status === "refreshing" || auth.status === "unknown") {
    try { auth = await refreshMe(); } catch { /* settled in refreshMe */ }
  }
  const enabled = await guestPlayEnabled();
  const plan = planStart({ kind: "intraday", enabled, status: auth.status, guest: auth.guest });
  if (plan === START_PLAN.LOGIN) {
    openAuthModal("login");
    return null;
  }
  if (plan === START_PLAN.REGISTER_LIMIT) {
    openAuthModal("register", { reason: GUEST_AUTH_REASON.LIMIT });
    return null;
  }
  if (plan === START_PLAN.REGISTER_FEATURE || plan === START_PLAN.GUEST_PLAY) {
    openAuthModal("register", { reason: GUEST_AUTH_REASON.FEATURE });
    return null;
  }
  return auth;
}

function loadStake() {
  try {
    const n = Number(localStorage.getItem(STAKE_KEY));
    if (isValidStake(n)) return n;
  } catch { /* private mode */ }
  return 50;
}

function saveStake(n) {
  try { localStorage.setItem(STAKE_KEY, String(n)); } catch { /* private mode */ }
}

function balanceOf(auth) {
  const n = Number(auth && auth.user && auth.user.jiuCoinBalance);
  return Number.isFinite(n) ? n : null;
}

function renderStake(auth) {
  const input = $("intradayStakeInput");
  if (input && document.activeElement !== input) input.value = String(stakePick);
  const bal = balanceOf(auth || getAuthState());
  const balEl = $("intradayStakeBalance");
  if (balEl) balEl.textContent = bal == null ? "" : `余额 ${bal}`;
  const ok = bal == null || bal >= stakePick;
  const confirm = $("intradayStakeConfirm");
  const label = confirm && confirm.querySelector(".ctl-label");
  if (label) label.textContent = ok ? `下注 ${stakePick}` : "韭币不足";
  if (confirm) confirm.disabled = !ok;
  const presets = $("intradayStakePresets");
  if (presets) {
    for (const b of presets.querySelectorAll("button")) {
      b.classList.toggle("is-on", Number(b.dataset.v) === stakePick);
    }
  }
}

function setStake(n) {
  stakePick = clampStake(n);
  saveStake(stakePick);
  renderStake(getAuthState());
}

export async function openIntradayStake() {
  if (busy) return;
  const auth = await ensurePlayer();
  if (!auth) return;
  const bal = balanceOf(auth);
  if (bal != null && bal < STAKE_MIN) {
    showToast("韭币不足，无法投入这么多", "error");
    return;
  }
  stakePick = loadStake();
  if (bal != null && bal < stakePick) stakePick = clampStake(bal);
  renderStake(auth);
  const sheet = $("intradayStakeSheet");
  if (!sheet) {
    await startIntradayGame(stakePick);
    return;
  }
  openCtlSheet(sheet, { focusSelector: "#intradayStakeConfirm" });
}

export async function startIntradayGame(stake) {
  if (!isValidStake(stake)) {
    await openIntradayStake();
    return;
  }
  if (busy) return;
  busy = true;
  try {
    const auth = await ensurePlayer();
    if (!auth) return;
    const bal = balanceOf(auth);
    if (bal != null && bal < stake) {
      showToast("韭币不足，无法投入这么多", "error");
      return;
    }
    const sheet = $("intradayStakeSheet");
    if (sheet && !sheet.hidden) closeCtlSheet(sheet);
    showToast("正在开局…", "info");
    await ensureEcharts();
    const key = newKey();
    const created = await postSession(key, stake);
    const data = created.data;
    const days = await loadBars(data.code);
    const pack = days[data.date];
    if (!pack || !barsLookValid(pack.bars) || pack.prev !== data.prevCloseCents) {
      await postForfeit(data.id);
      throw new Error("这只股票的分时暂时读不出来");
    }
    try { await refreshMe(); } catch { /* the round still starts */ }
    await beginRound({ ...data, bars: pack.bars });
  } catch (err) {
    explain(err);
  } finally {
    busy = false;
  }
}

function syncIndicatorChrome() {
  const screen = $("intradayScreen");
  if (screen) screen.classList.toggle("is-osc", indicator === "macd" || indicator === "rsi");
  const note = INTRADAY_INDICATOR_NOTES[indicator] || "";
  for (const id of ["intradayIndicatorNote", "intradaySettleIndicatorNote"]) {
    const el = $(id);
    if (!el) continue;
    el.hidden = !note;
    el.textContent = note;
  }
  for (const id of ["intradayIndicator", "intradaySettleIndicator"]) {
    const el = $(id);
    if (el && el.value !== indicator) el.value = indicator;
  }
}

function onIndicator(value) {
  indicator = value === "" || INTRADAY_INDICATOR_NOTES[value] ? value : "";
  syncIndicatorChrome();
  if (play && play.phase === "play") paintPlay();
  else if (play && play.phase === "settled") {
    paintSettleChart();
    if (settleChart) settleChart.resize();
  }
}

export function initIntraday() {
  window.startIntradayGame = startIntradayGame;
  window.openIntradayStake = openIntradayStake;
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
  if (again) again.addEventListener("click", () => { busy = false; openIntradayStake(); });
  if (back) {
    back.addEventListener("click", () => {
      leaveIntraday();
      if (typeof window.showPlayModes === "function") window.showPlayModes();
    });
  }
  for (const id of ["intradayIndicator", "intradaySettleIndicator"]) {
    const el = $(id);
    if (el) el.addEventListener("change", () => onIndicator(el.value));
  }
  const minus = $("intradayStakeMinus");
  const plus = $("intradayStakePlus");
  const input = $("intradayStakeInput");
  const presets = $("intradayStakePresets");
  const confirm = $("intradayStakeConfirm");
  const close = $("intradayStakeClose");
  if (minus) minus.addEventListener("click", () => setStake(stakePick - 10));
  if (plus) plus.addEventListener("click", () => setStake(stakePick + 10));
  if (input) {
    input.addEventListener("change", () => setStake(input.value));
  }
  if (presets) {
    presets.addEventListener("click", (event) => {
      const btn = event.target.closest("button");
      if (!btn || !btn.dataset.v) return;
      setStake(Number(btn.dataset.v));
    });
  }
  if (confirm) confirm.addEventListener("click", () => { startIntradayGame(stakePick); });
  if (close) {
    close.addEventListener("click", () => {
      const sheet = $("intradayStakeSheet");
      if (sheet) closeCtlSheet(sheet);
    });
  }
  const retry = $("intradaySettleRetry");
  if (retry) {
    retry.addEventListener("click", async () => {
      if (!play || play.phase !== "settled") return;
      retry.disabled = true;
      await requestSettle();
      retry.disabled = false;
      await paintSettlement();
    });
  }
  window.addEventListener("pagehide", () => {
    if (play && play.phase === "play" && play.sessionId) void postForfeit(play.sessionId);
  });
  if (presets && !presets.childElementCount) {
    presets.innerHTML = STAKE_PRESETS.map((n) => `<button type="button" data-v="${n}">${n}</button>`).join("");
  }
  stakePick = loadStake();
  if (input) {
    input.min = String(STAKE_MIN);
    input.max = String(STAKE_MAX);
  }
}
