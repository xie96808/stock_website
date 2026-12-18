/**
 * 分时对战结算页。Markup is a pure string so tests can render it without a browser.
 * The chart is mounted afterwards.
 */
import { ensureEcharts } from "../echarts-loader.js";
import { INTRADAY_TIMES, centsToYuan, formatReturnPct, returnTone } from "../../shared/intraday.js";
import { compareRowBetter } from "../../shared/pvpIntraday.js";
import { buildIntradayOption } from "../intraday-chart.js";
import { escapeHtml, formatCoin } from "./copy.js";
import { appendRankProgress } from "./profile-battle.js";
import { setPvpAvatar } from "./bot-art.js";

function signedPct(ratio) {
  return formatReturnPct(ratio);
}

function headline(view) {
  const outcome = view?.me?.outcome;
  if (outcome === "win") return "你赢了";
  if (outcome === "loss") return "你输了";
  if (outcome === "draw") return "平局";
  return "对战结束";
}

function subtitle(view) {
  const mine = view?.compare?.me?.tReturn;
  const opp = view?.compare?.opponent?.tReturn;
  if (!Number.isFinite(mine) || !Number.isFinite(opp)) {
    if (view?.terminal?.reason === "forfeit" && view?.me?.outcome === "win") return "对手认输";
    if (view?.terminal?.reason === "forfeit" && view?.me?.outcome === "loss") return "你已认输";
    return view?.review?.verdict || "";
  }
  if (mine === opp) return `做 T 收益相同 ${signedPct(mine)}`;
  if (mine > opp) return `做 T 收益更高 ${signedPct(mine)} · 对手 ${signedPct(opp)}`;
  return `对手做 T 收益更高 ${signedPct(opp)} · 你 ${signedPct(mine)}`;
}

function coinLine(view) {
  const entry = Number(view?.economy?.entryCost) || 20;
  const win = Number(view?.economy?.winReward) || 35;
  const outcome = view?.me?.outcome;
  if (outcome === "win") return `到账 ${win} · 入场 ${entry}`;
  if (outcome === "draw") return `退回 ${entry}`;
  if (outcome === "loss") return `净减 ${entry}`;
  return "";
}

function ratingLine(view) {
  const before = view?.me?.ratingBefore;
  const after = view?.me?.ratingAfter;
  if (before == null || after == null) return "";
  return `${before} → ${after}`;
}

function seatCard(which, face, view) {
  const seat = which === "me" ? view.me : view.opponent;
  const outcome = seat?.outcome;
  const win = outcome === "win";
  const loss = outcome === "loss";
  const cls = `pvp-id-seat${win ? " is-win" : ""}${loss ? " is-loss" : ""}`;
  const role = which === "me" ? "我" : "对手";
  const tag = outcome === "win" ? "胜" : outcome === "loss" ? "负" : outcome === "draw" ? "平" : "";
  const ret = Number.isFinite(which === "me" ? view?.compare?.me?.tReturn : view?.compare?.opponent?.tReturn)
    ? signedPct(which === "me" ? view.compare.me.tReturn : view.compare.opponent.tReturn)
    : signedPct((seat?.returnPpm ?? 0) / 1e6);
  const coin = formatCoin(seat?.coinDelta);
  return `<article class="${cls}" data-seat="${which}">
    <img class="pvp-id-avatar" data-avatar="${which}" alt="" width="44" height="44">
    <p class="pvp-id-seat-role">${role}${tag ? ` · ${tag}` : ""}</p>
    <strong class="pvp-id-seat-name">${escapeHtml(face?.nickname || role)}</strong>
    <p class="pvp-id-seat-ret ${returnTone(which === "me" ? view?.compare?.me?.tReturn : view?.compare?.opponent?.tReturn)}">${which === "me" ? "我的做 T 收益" : "对手做 T 收益"} ${ret}</p>
    <p class="pvp-id-seat-coin">韭币 ${escapeHtml(coin)}</p>
  </article>`;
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

function sideText(sides) {
  if (!sides?.length) return "";
  return sides.map((s) => (s === "buy" ? "买" : "卖")).join("、");
}

export function intradayTimelineRows(view) {
  const groups = new Map();
  const push = (trade, who) => {
    if (!trade || !Number.isInteger(trade.index)) return;
    const row = groups.get(trade.index) || { index: trade.index, me: [], opp: [], priceCents: trade.priceCents };
    row[who].push(trade.side);
    if (Number.isInteger(trade.priceCents)) row.priceCents = trade.priceCents;
    groups.set(trade.index, row);
  };
  for (const t of view?.me?.trades || []) push(t, "me");
  for (const t of view?.opponent?.trades || []) push(t, "opp");
  return [...groups.values()].sort((a, b) => a.index - b.index);
}

function timelineTable(view) {
  const rows = intradayTimelineRows(view);
  if (!rows.length) return `<p class="pvp-id-empty">这局没有成交。</p>`;
  const body = rows.map((row) => {
    const time = INTRADAY_TIMES[row.index] || "";
    return `<tr><td>${escapeHtml(time)}</td><td>${escapeHtml(sideText(row.me))}</td><td>${escapeHtml(sideText(row.opp))}</td><td>${escapeHtml(centsToYuan(row.priceCents))}</td></tr>`;
  }).join("");
  return `<table class="pvp-id-trades">
    <thead><tr><th>时间</th><th>我方</th><th>对手</th><th>成交价</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

export function intradayResultMarkup(view) {
  const id = view?.identity || {};
  const title = [id.stockName, id.stockCode].filter(Boolean).join(" ");
  const review = view?.review || {};
  const delta = view?.me?.ratingDelta;
  const coin = view?.me?.coinDelta;
  return `<div class="pvp-id-result">
    <header class="pvp-id-banner">
      <p class="pvp-id-chips"><span class="pvp-id-chip">分时对战</span><span class="pvp-id-chip">约 60 秒</span></p>
      <h2 class="pvp-id-headline">${escapeHtml(headline(view))}</h2>
      <p class="pvp-id-sub">${escapeHtml(subtitle(view))}</p>
      <div class="pvp-id-sums">
        <div class="pvp-id-sum"><span>段位分</span><strong>${escapeHtml(formatCoin(delta))}</strong><small>${escapeHtml(ratingLine(view))}</small></div>
        <div class="pvp-id-sum"><span>韭币</span><strong>${escapeHtml(formatCoin(coin))}</strong><small>${escapeHtml(coinLine(view))}</small></div>
      </div>
    </header>
    <div class="pvp-id-vs">
      ${seatCard("me", view?.me, view)}
      <span class="pvp-id-vs-mark">VS</span>
      ${seatCard("opp", view?.opponent, view)}
    </div>
    <section class="pvp-id-card">
      <h3>双方买卖点</h3>
      <div class="pvp-id-toggles" role="group" aria-label="买卖点图层">
        <button type="button" data-layer="me" aria-pressed="true">我方</button>
        <button type="button" data-layer="opp" aria-pressed="true">对手</button>
        <button type="button" data-layer="prev" aria-pressed="true">昨收</button>
        <button type="button" data-layer="avg" aria-pressed="true">均价</button>
        <button type="button" data-layer="theory" aria-pressed="true">理论最佳</button>
      </div>
      <div class="pvp-id-result-chart" data-chart></div>
      <p class="pvp-id-legend"><span class="is-me">红买 / 绿卖 · 我</span><span class="is-opp">蓝△买 / 紫▽卖 · 对手</span><span class="is-theory">金色虚线 · 理论最佳</span></p>
      ${timelineTable(view)}
    </section>
    <section class="pvp-id-card">
      <h3>关键数据对比</h3>
      <p class="pvp-id-note">高亮的是这一项更好。</p>
      ${compareTable(view)}
    </section>
    <section class="pvp-id-card pvp-id-review">
      <h3>当天分时与胜负复盘</h3>
      <p class="pvp-id-stock">${escapeHtml(title || "行情")}</p>
      <p class="pvp-id-date">${escapeHtml(id.tradeDate || "")}</p>
      <p><b>走势</b> ${escapeHtml(review.trend || "")}</p>
      <p><b>胜负</b> ${escapeHtml(review.verdict || "")}</p>
      <p><b>理论最佳</b> ${escapeHtml(review.theory || "")}</p>
    </section>
    <section class="pvp-id-card pvp-id-elo">
      <p class="pvp-id-elo-kicker">段位分 · 与日 K 对战共用</p>
      <strong class="pvp-id-elo-num">${escapeHtml(view?.me?.ratingTitle || "")} ${escapeHtml(formatCoin(delta))}</strong>
      <p class="pvp-id-elo-range">${escapeHtml(ratingLine(view))}</p>
      <div data-rank></div>
      <button type="button" class="pvp-btn ctl ctl-danger pvp-id-report" data-report>举报</button>
    </section>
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
      label: { show: true, formatter: "理论", color: "#8a6a10", fontSize: 10, position: "top" },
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

export function releaseIntradayResultChart() {
  try { resultChart?.dispose(); } catch { /* already gone */ }
  resultChart = null;
}

async function paintChart(root, view) {
  const node = root.querySelector("[data-chart]");
  const bars = view?.market?.bars;
  if (!node || !Array.isArray(bars) || !bars.length || !view?.market?.prevCloseCents) return;
  const echarts = await ensureEcharts();
  if (!root.isConnected) return;
  if (!resultChart || resultChart.getDom() !== node) {
    try { resultChart?.dispose(); } catch { /* ignore */ }
    resultChart = echarts.init(node, null, { renderer: "canvas" });
  }
  const colors = themeColors();
  const showMe = layerOn(root, "me");
  const showOpp = layerOn(root, "opp");
  const showTheory = layerOn(root, "theory");
  const theory = showTheory ? theoryMarks(view, colors) : { marks: [], lines: [] };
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
    colors,
  });
  resultChart.setOption(option, true);
  resultChart.resize();
}

export async function mountIntradayResult(root, view) {
  if (!root) return;
  root.innerHTML = intradayResultMarkup(view);
  root.hidden = false;
  const me = root.querySelector('[data-avatar="me"]');
  const opp = root.querySelector('[data-avatar="opp"]');
  if (me) setPvpAvatar(me, view?.me || { avatarId: 1 }, { size: 44 });
  if (opp) setPvpAvatar(opp, view?.opponent || { avatarId: 1 }, { size: 44 });
  const rank = root.querySelector("[data-rank]");
  if (rank && Number.isFinite(Number(view?.me?.ratingAfter))) appendRankProgress(rank, Number(view.me.ratingAfter));
  root.querySelector("[data-report]")?.addEventListener("click", () => {
    document.getElementById("pvpReportToggle")?.click();
  });
  root.querySelectorAll("[data-layer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const on = btn.getAttribute("aria-pressed") !== "false";
      btn.setAttribute("aria-pressed", on ? "false" : "true");
      paintChart(root, view).catch(() => {});
    });
  });
  try {
    await paintChart(root, view);
  } catch (err) {
    console.warn("intraday pvp result chart failed", err);
  }
}
