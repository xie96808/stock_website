/**
 * Live 分时对战 room. The chart only draws minutes the server has revealed.
 * Opponent trades stay hidden; the top bar shows their return only.
 */
import { ensureEcharts } from "../echarts-loader.js";
import { buildIntradayOption } from "../intraday-chart.js";
import {
  INTRADAY_BAR_COUNT,
  INTRADAY_TIMES,
  formatReturnPct,
  positionHint,
  returnTone,
} from "../../shared/intraday.js";
import {
  PVP_INTRADAY_BAR_MS,
  PVP_INTRADAY_DURATION_MS,
} from "../../shared/pvpIntraday.js";
import { actionKey, pvpFetch } from "./transport.js";
import { setPvpAvatar } from "./bot-art.js";

let chart = null;
let chartMatch = "";
let tradeN = 0;
let sending = false;

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => (cs.getPropertyValue(name) || "").trim() || fallback;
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

export function stopIntradayRoom() {
  try { chart?.dispose(); } catch { /* ignore */ }
  chart = null;
  chartMatch = "";
  sending = false;
}

function knownBars(view) {
  const bars = view?.market?.bars;
  return Array.isArray(bars) ? bars : [];
}

function progressOf(view, fetchedAt) {
  const bars = knownBars(view);
  const start = Number(view?.startedAt);
  if (!Number.isFinite(start)) return 0;
  const elapsed = serverNow(view, fetchedAt) - start;
  if (elapsed <= 0) return 0;
  const raw = elapsed / (Number(view?.barMs) || PVP_INTRADAY_BAR_MS);
  return Math.max(0, Math.min(bars.length, raw));
}

async function paintChart(view, fetchedAt) {
  const node = document.getElementById("pvpIdChart");
  const bars = knownBars(view);
  const prev = view?.market?.prevCloseCents;
  if (!node || !Number.isInteger(prev)) return;
  if (!bars.length) {
    node.replaceChildren();
    return;
  }
  const echarts = await ensureEcharts();
  if (chartMatch !== view.matchId) {
    stopIntradayRoom();
    chartMatch = view.matchId;
  }
  if (!chart) chart = echarts.init(node, null, { renderer: "canvas" });
  const indicator = document.getElementById("pvpIdIndicator")?.value || "";
  chart.setOption(buildIntradayOption({
    bars,
    axisCount: INTRADAY_BAR_COUNT,
    prevCloseCents: prev,
    progress: progressOf(view, fetchedAt),
    trades: view?.me?.trades || [],
    showNow: true,
    showPrevClose: true,
    indicator,
    colors: themeColors(),
  }), { replaceMerge: ["series"] });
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
  if (elapsed < 0) {
    const left = Math.max(1, Math.ceil(-elapsed / 1000));
    if (clock) clock.textContent = "即将开始";
    if (countdown) {
      countdown.hidden = false;
      countdown.textContent = String(left);
    }
    if (buy) buy.disabled = true;
    if (sell) sell.disabled = true;
    if (hint) hint.textContent = "两边同时开跑";
    return;
  }
  if (countdown) countdown.hidden = true;
  const index = Math.min(
    (knownBars(view).length || 1) - 1,
    Math.max(0, Math.floor(elapsed / (Number(view?.barMs) || PVP_INTRADAY_BAR_MS)))
  );
  const time = INTRADAY_TIMES[index] || "";
  const remain = Math.max(0, Math.ceil((PVP_INTRADAY_DURATION_MS - elapsed) / 1000));
  if (clock) clock.textContent = `${time} · 剩余 ${remain} 秒`;
  const canBuy = !!view?.me?.canBuy && !sending;
  const canSell = !!view?.me?.canSell && !sending;
  if (buy) buy.disabled = !canBuy;
  if (sell) sell.disabled = !canSell;
  if (hint) {
    const shares = Number(view?.me?.shares);
    const price = knownBars(view)[index]?.[0];
    if (Number.isInteger(shares) && Number.isInteger(view?.me?.cashCents) && Number.isInteger(view?.market?.prevCloseCents)) {
      hint.textContent = positionHint({
        shares,
        cashCents: view.me.cashCents,
        prevCloseCents: view.market.prevCloseCents,
        trades: [],
      }, price);
    } else {
      hint.textContent = "每次一整份 · 不能暂停";
    }
  }
}

export function syncIntradayRoom(view, fetchedAt) {
  paintChrome(view, fetchedAt);
  paintChart(view, fetchedAt).catch(() => {});
}

export function tickIntradayRoom(view, fetchedAt) {
  if (!view || view.mode !== "intraday" || view.status !== "playing") return;
  paintChrome(view, fetchedAt);
  if (chart) {
    const bars = knownBars(view);
    const prev = view?.market?.prevCloseCents;
    if (!bars.length || !Number.isInteger(prev)) return;
    const indicator = document.getElementById("pvpIdIndicator")?.value || "";
    chart.setOption(buildIntradayOption({
      bars,
      axisCount: INTRADAY_BAR_COUNT,
      prevCloseCents: prev,
      progress: progressOf(view, fetchedAt),
      trades: view?.me?.trades || [],
      showNow: true,
      indicator,
      colors: themeColors(),
    }), { replaceMerge: ["series"] });
  }
}

export function onIntradayLive(msg, view, fetchedAtRef) {
  if (!view || msg?.matchId !== view.matchId) return view;
  const next = {
    ...view,
    serverNow: msg.serverNow ?? view.serverNow,
    startedAt: msg.startedAt ?? view.startedAt,
    barIndex: msg.barIndex,
    phase: msg.phase,
    revision: msg.revision ?? view.revision,
    market: {
      prevCloseCents: msg.prevCloseCents ?? view.market?.prevCloseCents,
      bars: Array.isArray(msg.bars) ? msg.bars : (view.market?.bars || []),
    },
    me: {
      ...view.me,
      returnRatio: msg.myReturn,
      shares: msg.shares ?? view.me?.shares,
      canBuy: msg.canBuy,
      canSell: msg.canSell,
    },
    opponent: {
      ...view.opponent,
      returnRatio: msg.opponentReturn,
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
  const msg = document.getElementById("pvpIdMsg");
  buy?.addEventListener("click", () => { submit("buy", getView, setView, refresh).catch(() => {}); });
  sell?.addEventListener("click", () => { submit("sell", getView, setView, refresh).catch(() => {}); });
  indicator?.addEventListener("change", () => {
    const view = getView();
    if (view) paintChart(view, Date.now()).catch(() => {});
  });
  msg?.addEventListener("click", () => {
    document.getElementById("pvpMsgOpen")?.click();
  });
}

async function submit(side, getView, setView, refresh) {
  const view = getView();
  if (!view || sending || view.status !== "playing" || view.phase === "countdown") return;
  const index = Number.isInteger(view.barIndex) ? view.barIndex : null;
  if (index == null || index < 0) return;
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
    if (current && data?.accepted) {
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
    }
  } catch (err) {
    const note = document.getElementById("pvpIdHint");
    if (note) note.textContent = err.message || "这一笔没成交";
    refresh?.().catch(() => {});
  } finally {
    sending = false;
    const latest = getView();
    if (latest) paintChrome(latest, Date.now());
  }
}
