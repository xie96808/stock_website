/**
 * 分时对战结算页。Markup is a pure string so tests can render it without a browser.
 * The chart is mounted afterwards.
 */
import { ensureEcharts } from "../echarts-loader.js";
import { formatReturnPct } from "../../shared/intraday.js";
import { INTRADAY_BASE_STAKE } from "../../shared/stake.js";
import { pickDefaultReviewTrade } from "../../shared/intradayReview.js";
import { compareRowBetter } from "../../shared/pvpIntraday.js";
import { buildIntradayOption, PVP_CHART_LAYOUT } from "../intraday-chart.js";
import { technicalReview } from "./intraday-review.js";
import { escapeHtml } from "./copy.js";
import { intradayReviewCardMarkup } from "../intraday-review-markup.js";

function signedPct(ratio) {
  return formatReturnPct(ratio);
}

function cell(text, better) {
  return `<td class="${better ? "is-better" : ""}">${escapeHtml(text)}</td>`;
}

function compareTable(view) {
  const me = view?.compare?.me || {};
  const opp = view?.compare?.opponent || {};
  const hold = view?.compare?.holdReturn;
  const rows = [
    ["做 T 收益", "tReturn", signedPct(me.tReturn), signedPct(opp.tReturn)],
    ["相对一直拿着", "alpha", signedPct(me.alpha), signedPct(opp.alpha)],
    ["最大回撤", "mdd", signedPct(-(me.mdd || 0)), signedPct(-(opp.mdd || 0))],
    ["买入 / 卖出次数", "count", `${me.buyCount || 0} / ${me.sellCount || 0}`, `${opp.buyCount || 0} / ${opp.sellCount || 0}`],
  ];
  const body = rows.map(([label, key, a, b]) => {
    const side = key === "count" ? null : compareRowBetter(key, key === "mdd" ? me.mdd : me[key], key === "mdd" ? opp.mdd : opp[key]);
    return `<tr><th>${label}</th>${cell(a, side === "me")}${cell(b, side === "opp")}</tr>`;
  }).join("");
  return `<table class="pvp-id-table">
    <thead><tr><th>指标</th><th>我</th><th>对手</th></tr></thead>
    <tbody>${body}
      <tr class="is-ref"><th>一直拿着（参照）</th><td colspan="2">${escapeHtml(signedPct(hold))}</td></tr>
    </tbody>
  </table>`;
}

function ensureUnlockedReview(play) {
  if (!play || !play.review || !play.review.unlocked) return;
  if (Number.isInteger(play.review.tradeIndex) && play.pos.trades[play.review.tradeIndex]) return;
  const input = {
    bars: play.bars,
    prevCloseCents: play.pos.prevCloseCents,
    stake: play.stake,
    trades: play.pos.trades,
    allowDebt: play.allowDebt,
  };
  play.review.tradeIndex = pickDefaultReviewTrade(input);
  play.review.barIndex = play.pos.trades[play.review.tradeIndex].index;
}

export function playFromIntradayView(view, prevPlay = null) {
  const trades = Array.isArray(view?.me?.trades) ? view.me.trades : [];
  const bars = Array.isArray(view?.market?.bars) ? view.market.bars : [];
  const prevCloseCents = view?.market?.prevCloseCents;
  const same = prevPlay && prevPlay.sessionId === view?.matchId;
  const play = {
    sessionId: view?.matchId || "",
    matchId: view?.matchId || "",
    bars,
    stake: INTRADAY_BASE_STAKE,
    allowDebt: true, // Matches PvP order validation, including archived matches.
    phase: view?.status === "settled" ? "settled" : "",
    settleError: "",
    playerNickname: view?.me?.nickname || "",
    guest: false,
    pos: { trades, prevCloseCents },
    review: same ? prevPlay.review : null,
    reviewBusy: false,
  };
  if (view?.deepReview?.unlocked) {
    play.review = play.review || {};
    play.review.unlocked = true;
    ensureUnlockedReview(play);
  }
  return play;
}

export function intradayResultMarkup(view) {
  const id = view?.identity || {};
  const title = [id.stockName, id.stockCode].filter(Boolean).join(" ");
  const review = technicalReview(view);
  const when = [title, id.tradeDate].filter(Boolean).join(" · ");
  return `<div class="pvp-id-extra">
    <section class="pvp-explain">
      <p class="pvp-explain-label">双方买卖点</p>
      <div class="pvp-id-toggles" role="group" aria-label="买卖点图层">
        <button type="button" data-layer="me" aria-pressed="true">我方</button>
        <button type="button" data-layer="opp" aria-pressed="true">对手</button>
        <button type="button" data-layer="prev" aria-pressed="true">昨收</button>
        <button type="button" data-layer="avg" aria-pressed="true">均价</button>
        <button type="button" data-layer="theory" aria-pressed="true">理论最佳</button>
      </div>
      <div class="pvp-id-result-chart" data-chart></div>
      <p class="pvp-explain-note pvp-id-legend"><span class="is-me">红买 / 绿卖 · 我</span><span class="is-opp">蓝△买 / 紫▽卖 · 对手</span><span class="is-theory">金色虚线 · 理论最佳</span></p>
    </section>
    ${intradayReviewCardMarkup()}
    <section class="pvp-explain">
      <p class="pvp-explain-label">关键数据对比</p>
      ${compareTable(view)}
    </section>
    ${review.length ? `<section class="pvp-explain">
      <p class="pvp-explain-label">分时技术复盘</p>
      <p class="pvp-explain-note">${escapeHtml(when)}</p>
      ${review.map(([title, body]) => `<p class="pvp-explain-note"><b>${escapeHtml(title)}</b> ${escapeHtml(body)}</p>`).join("")}
    </section>` : ""}
  </div>`;
}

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
    split: dark ? "rgba(232, 214, 186, 0.08)" : "rgba(90, 74, 58, 0.07)",
  };
}

function yuan(cents) {
  return cents / 100;
}

function layerOn(root, name) {
  const btn = root.querySelector(`[data-layer="${name}"]`);
  return !btn || btn.getAttribute("aria-pressed") !== "false";
}

function theoryMarks(view, colors) {
  const plan = view?.theory;
  const bars = view?.market?.bars || [];
  if (!plan || plan.kind === "hold" || !bars.length) return { marks: [], lines: [] };
  const marks = [];
  const lines = [];
  for (const key of ["sell", "buy"]) {
    const index = plan[key];
    if (!Number.isInteger(index) || index < 0 || !bars[index]) continue;
    marks.push({
      coord: [index, yuan(bars[index][0])],
      symbol: "diamond",
      symbolSize: 12,
      itemStyle: { color: "#c9a227", borderColor: "#8a6a10", borderWidth: 1 },
      label: {
        show: true,
        formatter: "理论最佳",
        color: "#8a6a10",
        fontSize: 10,
        fontWeight: 700,
        position: "top",
        distance: 6,
        backgroundColor: "rgba(247, 241, 230, 0.92)",
        padding: [1, 4],
        borderRadius: 3,
      },
    });
    lines.push({
      xAxis: index,
      label: { show: false },
      lineStyle: { type: "dashed", color: "#c9a227", width: 1.2 },
    });
  }
  return { marks, lines, colors };
}

function oppMarks(trades) {
  return (trades || []).filter((t) => Number.isInteger(t.index)).map((t) => ({
    coord: [t.index, yuan(t.priceCents)],
    symbol: "triangle",
    symbolRotate: t.side === "sell" ? 180 : 0,
    symbolSize: 14,
    itemStyle: {
      color: t.side === "buy" ? "#2f6f9f" : "#7a4ea3",
      borderColor: "#fffdf6",
      borderWidth: 1,
    },
    label: { show: false },
  }));
}

let resultChart = null;
let resultObserver = null;
let reviewPlay = null;
let mountedRoot = null;
let mountedView = null;
let reviewApi = null;

function disposeChartOnly() {
  resultObserver?.disconnect();
  resultObserver = null;
  try { resultChart?.dispose(); } catch { /* already gone */ }
  resultChart = null;
}

export function releaseIntradayResultChart() {
  disposeChartOnly();
  reviewPlay = null;
  mountedRoot = null;
  mountedView = null;
}

async function loadReviewApi() {
  if (!reviewApi) reviewApi = await import("../intraday-review.js");
  return reviewApi;
}

async function paintChart(root, view) {
  const node = root.querySelector("[data-chart]");
  const bars = view?.market?.bars;
  if (!node || !Array.isArray(bars) || !bars.length || !view?.market?.prevCloseCents) return;
  const echarts = await ensureEcharts();
  if (!root.isConnected) return;
  if (!resultChart || resultChart.getDom() !== node) {
    disposeChartOnly();
    resultChart = echarts.init(node, null, { renderer: "canvas" });
    if (typeof ResizeObserver === "function") {
      resultObserver = new ResizeObserver(() => {
        if (node.clientWidth && resultChart?.getDom() === node) resultChart.resize();
      });
      resultObserver.observe(node);
    }
  }
  const colors = themeColors();
  const showMe = layerOn(root, "me");
  const showOpp = layerOn(root, "opp");
  const showTheory = layerOn(root, "theory");
  const theory = showTheory ? theoryMarks(view, colors) : { marks: [], lines: [] };
  const review = reviewApi ? reviewApi.reviewChartOverlay(reviewPlay) : null;
  const option = buildIntradayOption({
    bars,
    prevCloseCents: view.market.prevCloseCents,
    progress: bars.length,
    trades: showMe ? (view.me?.trades || []) : [],
    extraMarks: showOpp ? oppMarks(view.opponent?.trades).concat(theory.marks) : theory.marks,
    extraMarkLines: theory.lines,
    showPrevClose: layerOn(root, "prev"),
    showNow: false,
    indicator: layerOn(root, "avg") ? "avg" : "",
    gridTop: 28,
    colors,
    review,
    ...PVP_CHART_LAYOUT,
  });
  resultChart.setOption(option, { notMerge: true, lazyUpdate: false });
  resultChart.resize();
}

async function paintReview(root) {
  if (!reviewPlay) return;
  const api = await loadReviewApi();
  api.paintIntradayReview(reviewPlay, {
    root,
    onChart: () => {
      if (mountedRoot && mountedView) paintChart(mountedRoot, mountedView).catch(() => {});
    },
  });
}

export async function mountIntradayResult(root, view) {
  if (!root) return;
  const prev = reviewPlay && reviewPlay.sessionId === view?.matchId ? reviewPlay : null;
  reviewPlay = playFromIntradayView(view, prev);
  mountedRoot = root;
  mountedView = view;
  root.innerHTML = intradayResultMarkup(view);
  root.hidden = false;
  root.querySelectorAll("[data-layer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const on = btn.getAttribute("aria-pressed") !== "false";
      btn.setAttribute("aria-pressed", on ? "false" : "true");
      paintChart(root, view).catch(() => {});
    });
  });
  const api = await loadReviewApi();
  api.bindIntradayReview({
    root,
    getPlay: () => reviewPlay,
    unlockUrl: (play) => `/api/v1/pvp/matches/${encodeURIComponent(play.sessionId)}/review`,
    onChart: () => {
      paintChart(root, view).catch(() => {});
    },
  });
  await paintReview(root);
  try {
    await paintChart(root, view);
  } catch (err) {
    console.warn("intraday pvp result chart failed", err);
  }
}
