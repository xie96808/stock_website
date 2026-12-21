import { setPvpAvatar } from "./bot-art.js";
import { displayAvatarUrl, getAuthState, openAuthModal, showToast } from "../auth.js";
import { showStampToast } from "../controls.js";
import { ensureEcharts } from "../echarts-loader.js";
import { buildKlineOption, relaxPvpMarkers } from "../kline-option.js";
import { Route, prepareScreen, activateScreen, setRouteHash } from "../screen-router.js";
import { buildPvpKlineAnalysis } from "./analysis-view.js";
import { coinIconHtml, refreshJiuCoinStatus } from "../jiu-coin.js";
import { colorReturnHtml, escapeHtml, formatCoin, formatPpm, formatWindow, marksFromView, reasonLabel, resultHeadline } from "./copy.js";
import { appendRankProgress, rankTitleWithIcon } from "./profile-battle.js";
import { actionKey, pvpFetch, whenAuthReady } from "./transport.js";
import { loadChunk } from "../chunk-reload.js";
import { GIFT_ART, hydrateGiftButton } from "./gift-art.js";
import { playGiftThrow } from "./gift-throw.js";

let chart = null;
let chartObserver = null;
let paintToken = 0;
let shown = null;
let fireworksTimer = 0;

function text(id, value) {
  const node = document.getElementById(id);
  if (node) node.textContent = value == null ? "" : String(value);
}

function html(id, value) {
  const node = document.getElementById(id);
  if (node) node.innerHTML = value || "";
}

function destroyChart() {
  paintToken += 1;
  if (chartObserver) {
    chartObserver.disconnect();
    chartObserver = null;
  }
  if (chart) {
    chart.dispose();
    chart = null;
  }
  window.resizePvpChart = null;
  window.clearTimeout(fireworksTimer);
  fireworksTimer = 0;
}

/** Drop a result chart when the player leaves this screen. */
export function releasePvpResult() {
  destroyChart();
  import("./intraday-result.js").then((mod) => mod.releaseIntradayResultChart()).catch(() => {});
  shown = null;
  const dialog = document.getElementById("pvpWinDialog");
  if (dialog) dialog.hidden = true;
}

function paintSeat(prefix, face, fallback) {
  const img = document.getElementById(`${prefix}Avatar`);
  const name = document.getElementById(`${prefix}Name`);
  const who = face?.nickname || fallback;
  if (name) name.textContent = who;
  if (img) {
    setPvpAvatar(img, face || { avatarId: 1 });
    img.alt = "";
  }
}

function paintSeats(view) {
  const auth = getAuthState().user;
  paintSeat("pvpResultMe", {
    nickname: view?.me?.nickname || auth?.nickname,
    avatarId: view?.me?.avatarId || auth?.avatarId || 1,
    avatarUrl: view?.me?.avatarUrl || auth?.avatarUrl || null,
    avatarFrame: view?.me?.avatarFrame || auth?.avatarFrame || null,
    avatarMedal: view?.me?.avatarMedal || auth?.avatarMedal || null,
  }, "我");
  paintSeat("pvpResultOpp", view?.opponent, "对手");
  const meCard = document.getElementById("pvpResultMeCard");
  const oppCard = document.getElementById("pvpResultOppCard");
  if (meCard) meCard.dataset.outcome = view?.me?.outcome || "";
  if (oppCard) oppCard.dataset.outcome = view?.opponent?.outcome || "";
}

function paintIdentity(prefix, view) {
  const name = document.getElementById(`${prefix}Identity`);
  const period = document.getElementById(`${prefix}Period`);
  const identity = view?.identity;
  if (name) {
    if (identity?.stockName) {
      name.hidden = false;
      const code = identity.stockCode ? ` (${identity.stockCode})` : "";
      name.textContent = `${identity.stockName}${code}`;
    } else {
      name.hidden = true;
      name.textContent = "";
    }
  }
  if (period) {
    const windowText = formatWindow(identity);
    period.hidden = !windowText;
    period.textContent = windowText;
  }
}

function paintReturn(id, ppm) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = formatPpm(ppm);
  node.classList.remove("pvp-up", "pvp-down", "pvp-flat");
  const value = Number(ppm);
  if (!Number.isFinite(value)) return;
  node.classList.add(value > 0 ? "pvp-up" : value < 0 ? "pvp-down" : "pvp-flat");
}

function paintReplay(view) {
  const replay = view?.replay;
  const curve = document.getElementById("pvpResultCurve");
  const gaps = document.getElementById("pvpResultGaps");
  const holdBox = document.getElementById("pvpResultHoldBox");
  if (curve) curve.replaceChildren();
  if (gaps) gaps.replaceChildren();
  if (!replay || replay.status !== "ready" || !replay.me) {
    if (holdBox) holdBox.hidden = true;
    text("pvpResultReplay", "");
    return;
  }
  const hold = replay.buyHoldPpm;
  if (holdBox) holdBox.hidden = hold == null;
  paintReturn("pvpResultReplay", hold);
  const rows = [
    ["我", replay.me],
    [view.opponent?.nickname || "对手", replay.opponent],
  ];
  for (const [name, side] of rows) {
    if (!side) continue;
    const last = side.curve?.[side.curve.length - 1];
    const item = document.createElement("li");
    const valued = side.valued ? " · 已估值" : "";
    item.innerHTML = `${escapeHtml(name)} ${colorReturnHtml(formatPpm(last?.returnPpm))} · 买 ${side.buyCount} · 卖 ${side.sellCount} · 曲线回撤 ${colorReturnHtml(formatPpm(drawdownPpm(side.curveMddPpm)))}${escapeHtml(valued)}`;
    curve?.appendChild(item);
  }
  for (const row of replay.divergences || []) {
    const item = document.createElement("li");
    item.textContent = row.text || "";
    gaps?.appendChild(item);
  }
}

/** Curve drawdown is a magnitude from the server; show it as a fall (-4.71%), never "+4.71%". */
function drawdownPpm(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return value == null ? null : 0;
  return -Math.abs(n);
}

/**
 * Match aborted before any round was played (e.g. ready_timeout): there is no market,
 * replay or opponent play to analyse, so the 复盘 / gift blocks are hidden instead of
 * showing 「复盘分析暂时不可用」.
 */
export function isUnplayedAbort(view) {
  return view?.status === "aborted" && !(Number(view?.resolvedRounds) > 0);
}

function paintAnalysis(view) {
  const node = document.getElementById("pvpResultAnalysis");
  if (!node) return null;
  if (isUnplayedAbort(view)) {
    node.innerHTML = "";
    return null;
  }
  const bars = view?.market?.bars;
  if (!Array.isArray(bars) || !bars.length) {
    node.innerHTML = "<p>复盘分析暂时不可用，胜负和奖励不受影响。</p>";
    return null;
  }
  try {
    const built = buildPvpKlineAnalysis(view);
    if (!built) {
      node.innerHTML = "<p>复盘分析暂时不可用，胜负和奖励不受影响。</p>";
      return null;
    }
    node.innerHTML = built.html;
    return built.bestPoints;
  } catch (err) {
    console.warn("pvp analysis failed", err);
    node.innerHTML = "<p>复盘分析暂时不可用，胜负和奖励不受影响。</p>";
    return null;
  }
}

function waitFrames(count = 2) {
  return new Promise((resolve) => {
    const step = () => {
      if (count <= 0) {
        resolve();
        return;
      }
      count -= 1;
      window.requestAnimationFrame(step);
    };
    step();
  });
}

async function paintChart(view, bestPoints) {
  const node = document.getElementById("pvpResultChart");
  const error = document.getElementById("pvpResultChartError");
  const market = view?.market;
  if (!node || !market?.bars?.length) {
    if (node) node.hidden = true;
    return;
  }
  const mine = ++paintToken;
  const bars = [...(market.history || []), ...(market.bars || [])];
  try {
    const echarts = await ensureEcharts();
    if (mine !== paintToken || shown?.matchId !== view.matchId) return;
    node.hidden = false;
    if (error) error.hidden = true;
    // Two rAFs so the result screen has a real box before echarts.init.
    await waitFrames(2);
    if (mine !== paintToken || shown?.matchId !== view.matchId) return;
    if (!chart) {
      chart = echarts.init(node);
      window.resizePvpChart = () => { if (chart) chart.resize(); };
      if (typeof ResizeObserver === "function") {
        chartObserver = new ResizeObserver(() => {
          window.requestAnimationFrame(() => { if (chart) chart.resize(); });
        });
        chartObserver.observe(node);
      }
    }
    const option = buildKlineOption({
      mode: "pvp",
      bars,
      historyLength: market.historyLength || 0,
      pvpMarks: marksFromView(view),
      bestPoints: bestPoints || null,
      showDataZoomSlider: false,
      resetDataZoom: true,
    });
    chart.setOption(option, { replaceMerge: ["series"] });
    relaxPvpMarkers(chart, option.series?.[0]?.markPoint?.data);
    chart.resize();
    window.setTimeout(() => { if (chart && mine === paintToken) chart.resize(); }, 80);
  } catch (err) {
    console.warn("pvp result chart failed", err);
    if (mine !== paintToken) return;
    if (error) error.hidden = false;
    node.hidden = true;
  }
}

function ensureSparks() {
  const host = document.getElementById("pvpFireworks");
  if (!host || host.childElementCount) return;
  const colors = ["#e05252", "#c45c3a", "#f5c542", "#8a7350", "#3db86a"];
  for (let i = 0; i < 18; i += 1) {
    const spark = document.createElement("i");
    const angle = (i / 18) * Math.PI * 2;
    spark.style.left = `${20 + (i * 11) % 60}%`;
    spark.style.top = `${18 + (i * 7) % 22}%`;
    spark.style.background = colors[i % colors.length];
    spark.style.color = colors[i % colors.length];
    spark.style.setProperty("--dx", `${Math.round(Math.cos(angle) * 128)}px`);
    spark.style.setProperty("--dy", `${Math.round(Math.sin(angle) * 86)}px`);
    spark.style.animationDelay = `${(i % 7) * 0.08}s`;
    host.append(spark);
  }
}

function coinPhrase(delta) {
  const icon = coinIconHtml({ size: 12 });
  if (delta == null || !Number.isFinite(Number(delta))) {
    return `<span class="jiu-coin-amt" aria-label="韭币未知">—${icon}</span>`;
  }
  const value = Number(delta);
  if (value > 0) {
    return `<span class="jiu-coin-amt" aria-label="获得 ${value} 韭币">获得 <span class="jiu-price-num">${value}</span>${icon}</span>`;
  }
  // Losses: no "失去 N" label (balance/fee logic unchanged; see 余额 in the hub).
  if (value < 0) return "";
  return `<span class="jiu-coin-amt" aria-label="韭币 0"><span class="jiu-price-num">0</span>${icon}</span>`;
}

function paintSettleReturn(id, ppm) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = formatPpm(ppm);
  node.classList.remove("pvp-up", "pvp-down", "pvp-flat");
  const value = Number(ppm);
  if (!Number.isFinite(value)) return;
  node.classList.add(value > 0 ? "pvp-up" : value < 0 ? "pvp-down" : "pvp-flat");
}

function paintSettleSide(which, face, fallback) {
  const img = document.getElementById(`pvpWin${which}Avatar`);
  const name = document.getElementById(`pvpWin${which}Name`);
  if (name) name.textContent = face?.nickname || fallback;
  if (img) {
    setPvpAvatar(img, face || { avatarId: 1 });
    img.alt = "";
  }
  paintSettleReturn(`pvpWin${which}Return`, face?.returnPpm);
  html(`pvpWin${which}Coin`, coinPhrase(face?.coinDelta));
}

function showSettle(view, celebrate) {
  const dialog = document.getElementById("pvpWinDialog");
  if (!dialog) return;
  if (!celebrate) {
    dialog.hidden = true;
    return;
  }
  const outcome = view?.me?.outcome || "";
  const fireworks = document.getElementById("pvpFireworks");
  window.clearTimeout(fireworksTimer);
  if (fireworks) {
    fireworks.hidden = outcome !== "win";
    fireworks.classList.remove("is-done");
  }
  if (outcome === "win") {
    ensureSparks();
    // Stop compositor work after a few bursts (CSS animation-iteration-count is finite).
    fireworksTimer = window.setTimeout(() => {
      fireworks?.classList.add("is-done");
    }, 4000);
  }
  text("pvpWinTitle", resultHeadline(view));
  const winTitle = document.getElementById("pvpWinTitle");
  if (winTitle) winTitle.dataset.outcome = outcome || "";
  const meSide = document.getElementById("pvpWinMeSide");
  const oppSide = document.getElementById("pvpWinOppSide");
  if (meSide) meSide.dataset.outcome = view?.me?.outcome || "";
  if (oppSide) oppSide.dataset.outcome = view?.opponent?.outcome || "";
  paintIdentity("pvpWin", view);
  const auth = getAuthState().user;
  paintSettleSide("Me", {
    nickname: view?.me?.nickname || auth?.nickname,
    avatarId: view?.me?.avatarId || auth?.avatarId || 1,
    avatarUrl: view?.me?.avatarUrl || auth?.avatarUrl || null,
    avatarFrame: view?.me?.avatarFrame || auth?.avatarFrame || null,
    avatarMedal: view?.me?.avatarMedal || auth?.avatarMedal || null,
    returnPpm: view?.me?.returnPpm,
    coinDelta: view?.me?.coinDelta,
    mddPpm: view?.me?.mddPpm,
  }, "我");
  paintSettleSide("Opp", view?.opponent, "对手");
  dialog.hidden = false;
  document.getElementById("pvpWinOk")?.focus();
}

function wireWin() {
  const dialog = document.getElementById("pvpWinDialog");
  const button = document.getElementById("pvpWinOk");
  if (!button || button.dataset.wired === "1") return;
  button.dataset.wired = "1";
  button.addEventListener("click", () => {
    if (dialog) dialog.hidden = true;
  });
}

function paintRating(view) {
  const box = document.getElementById("pvpResultRatingBox");
  const num = document.getElementById("pvpResultRating");
  const range = document.getElementById("pvpResultRatingRange");
  const progress = document.getElementById("pvpResultRankProgress");
  if (!box) return;

  const delta = view?.me?.ratingDelta;
  const before = view?.me?.ratingBefore;
  const after = view?.me?.ratingAfter;
  const scored = view?.terminal?.type === "completed" || view?.terminal?.type === "forfeited";
  const deltaOk = delta != null && Number.isFinite(Number(delta));

  // Never leave the box visible while empty (prior formatCoin throw did that).
  if (!scored || !deltaOk) {
    box.hidden = true;
    if (num) {
      num.textContent = "";
      num.classList.remove("pvp-up", "pvp-down", "pvp-flat");
    }
    if (range) {
      range.hidden = true;
      range.textContent = "";
    }
    if (progress) progress.replaceChildren();
    return;
  }

  const value = Number(delta);
  const deltaText = formatCoin(value);
  if (num) {
    num.textContent = deltaText;
    num.classList.remove("pvp-up", "pvp-down", "pvp-flat");
    num.classList.add(value > 0 ? "pvp-up" : value < 0 ? "pvp-down" : "pvp-flat");
  }
  if (range) {
    if (before != null && after != null && Number.isFinite(Number(before)) && Number.isFinite(Number(after))) {
      range.hidden = false;
      range.textContent = `${Number(before)} → ${Number(after)}`;
    } else {
      range.hidden = true;
      range.textContent = "";
    }
  }
  if (progress) {
    progress.replaceChildren();
    try {
      const titleText = view?.me?.ratingTitle || view?.me?.title || "";
      if (titleText) {
        const titleRow = document.createElement("p");
        titleRow.className = "pvp-result-rank-title";
        titleRow.append(rankTitleWithIcon(titleText));
        progress.append(titleRow);
      }
      appendRankProgress(progress, after);
    } catch (err) {
      console.warn("pvp rank progress failed", err);
    }
  }
  box.hidden = false;
}

function wireReport(view) {
  const form = document.getElementById("pvpReportForm");
  const note = document.getElementById("pvpReportNote");
  const toggle = document.getElementById("pvpReportToggle");
  const panel = document.getElementById("pvpReportPanel");
  if (note) note.textContent = "";
  if (panel) panel.hidden = true;
  if (toggle) toggle.setAttribute("aria-expanded", "false");
  if (toggle && toggle.dataset.wired !== "1") {
    toggle.dataset.wired = "1";
    toggle.addEventListener("click", () => {
      if (!panel) return;
      const open = panel.hidden;
      panel.hidden = !open;
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  if (!form) return;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!view?.matchId) return;
    const reason = document.getElementById("pvpReportReason")?.value || "other";
    const detail = document.getElementById("pvpReportDetail")?.value || "";
    const submit = document.getElementById("pvpReportSubmit");
    if (submit) submit.disabled = true;
    try {
      await pvpFetch(`/pvp/matches/${encodeURIComponent(view.matchId)}/report`, {
        method: "POST",
        body: { reason, detail },
        idempotencyKey: actionKey(view.matchId, "report"),
      });
      if (note) note.textContent = "已提交。";
    } catch (err) {
      if (submit) submit.disabled = false;
      if (note) note.textContent = err.message || "举报没有提交";
    }
  };
}

function wireGifts(view) {
  const box = document.getElementById("pvpGifts");
  const note = document.getElementById("pvpGiftNote");
  const confirm = document.getElementById("pvpGiftConfirm");
  if (!box || !note || !confirm) return;
  const canSend = !!view?.opponent?.userId && !!view?.matchId && !isUnplayedAbort(view);
  const gifts = view.gifts;
  box.hidden = !canSend || !gifts;
  if (box.hidden) return;
  const row = box.querySelector(".pvp-gift-row");
  const buttons = [...row.querySelectorAll(".pvp-gift-send")];
  let selected = null;
  let pending = false;
  function paint() {
    row.hidden = !!gifts.sent;
    confirm.hidden = !selected || !!gifts.sent;
    confirm.disabled = pending;
    note.textContent = gifts.sent ? "已送出" : gifts.effectOnly ? "陪练对局 · 付费礼物仅展示特效" : "";
    if (selected) {
      const price = gifts.prices[selected];
      const confirmLabel = confirm.querySelector(".ctl-label");
      if (pending) confirmLabel.textContent = "送出中…";
      else if (price) confirmLabel.innerHTML = `送出${escapeHtml(GIFT_ART[selected].name)} · <span class="jiu-coin-amt">${coinIconHtml({ size: 14 })}<span class="jiu-price-num">${price}</span></span>`;
      else confirmLabel.textContent = `送出${GIFT_ART[selected].name} · 免费`;
    }
    for (const button of buttons) {
      const kind = button.dataset.kind;
      const price = gifts.prices[kind];
      button.hidden = !Number.isInteger(price);
      button.disabled = pending || !!gifts.sent;
      button.setAttribute("aria-pressed", String(selected === kind));
      if (button.hidden) continue;
      button.setAttribute("aria-label", GIFT_ART[kind].name + "，" + (price ? String(price) : "免费"));
      button.dataset.tier = price >= 50 ? "ink" : price > 0 ? "gold" : "free";
      const tag = button.querySelector(".pvp-gift-price");
      if (price) tag.innerHTML = `${coinIconHtml({ size: 12 })}<span class="jiu-price-num">${price}</span>`;
      else tag.textContent = "免费";
    }
  }
  for (const button of buttons) {
    hydrateGiftButton(button);
    button.onclick = () => {
      if (pending || gifts.sent) return;
      selected = selected === button.dataset.kind ? null : button.dataset.kind;
      paint();
    };
  }
  confirm.onclick = async () => {
    if (!selected || pending || gifts.sent) return;
    const kind = selected;
    const button = buttons.find(item => item.dataset.kind === kind);
    pending = true;
    paint();
    try {
      const { data } = await pvpFetch(`/pvp/matches/${encodeURIComponent(view.matchId)}/reactions`, {
        method: "POST", body: {
          kind, expectedCost: gifts.prices[kind],
          ...(gifts.effectOnly && gifts.prices[kind] > 0 ? { effectOnly: true } : {}),
        },
      });
      gifts.sent = kind;
      if (data.cost > 0) {
        const toast = showStampToast("", "success");
        toast.innerHTML = `花费 <span class="jiu-coin-amt">${coinIconHtml({ size: 14 })}<span class="jiu-price-num">${data.cost}</span></span>，剩余 <span class="jiu-coin-amt">${coinIconHtml({ size: 14 })}<span class="jiu-price-num">${data.balance}</span></span>`;
        refreshJiuCoinStatus().catch(() => {});
      }
      if (shown === view) {
        try { playGiftThrow(kind, button, data.cost); } catch { /* nonessential animation */ }
      }
    } catch (err) {
      if (err.code === "ALREADY_SENT") gifts.sent = true;
      else if (err.code === "INSUFFICIENT_FUNDS") {
        const toast = showStampToast("", "error");
        toast.innerHTML = `<span class="jiu-coin-amt">${coinIconHtml({ size: 14 })}余额不足</span>`;
      } else showToast(err.message || "没能送出", "error");
    } finally {
      pending = false;
      if (shown === view) paint();
    }
  };
  paint();
}

function wireBlock(view) {
  const button = document.getElementById("pvpResultBlock");
  const note = document.getElementById("pvpReportNote");
  if (!button) return;
  const userId = view?.opponent?.userId;
  button.hidden = !userId;
  button.disabled = false;
  button.onclick = async () => {
    if (!userId) return;
    button.disabled = true;
    try {
      await pvpFetch("/pvp/blocks", {
        method: "POST",
        body: { userId },
        idempotencyKey: actionKey(userId, "block"),
      });
      if (note) note.textContent = "已屏蔽，之后不能再约战。这局的结果不变。";
    } catch (err) {
      button.disabled = false;
      if (note) note.textContent = err.message || "没能屏蔽";
    }
  };
}

function paintIntradayExtra(view) {
  const root = document.getElementById("pvpIntradayResult");
  const hold = document.getElementById("pvpResultHoldBox");
  const analysis = document.getElementById("pvpResultAnalysis");
  const pan = document.querySelector("#pvpResultScreen .pvp-chart-pan");
  const curve = document.getElementById("pvpResultCurve");
  const gaps = document.getElementById("pvpResultGaps");
  if (hold) hold.hidden = true;
  if (analysis) analysis.innerHTML = "";
  if (pan) pan.hidden = true;
  if (curve) curve.replaceChildren();
  if (gaps) gaps.replaceChildren();
  if (!root) return;
  import("./intraday-result.js")
    .then((mod) => mod.mountIntradayResult(root, view))
    .catch((err) => console.warn("intraday result failed", err));
}

function paintResultBody(view, { celebrate = false } = {}) {
  const intraday = view?.mode === "intraday";
  document.getElementById("pvpResultScreen")?.classList.toggle("pvp-result-intraday", intraday);
  const home = document.getElementById("pvpResultHome");
  if (home) home.hidden = true;
  const intraRoot = document.getElementById("pvpIntradayResult");
  if (!intraday && intraRoot) {
    intraRoot.hidden = true;
    intraRoot.replaceChildren();
    import("./intraday-result.js").then((mod) => mod.releaseIntradayResultChart()).catch(() => {});
  }
  const again = document.getElementById("pvpResultAgain");
  if (again) again.dataset.mode = view?.mode || "daily";
  text("pvpResultHeadline", resultHeadline(view));
  text("pvpResultReason", view?.terminal?.reason ? reasonLabel(view.terminal.reason) : "");
  paintReturn("pvpResultMe", view?.me?.returnPpm);
  html("pvpResultMeMeta", coinPhrase(view?.me?.coinDelta));
  text("pvpResultOppLabel", "对手收益");
  paintReturn("pvpResultOpp", view?.opponent?.returnPpm);
  text("pvpResultOppMeta", "");
  paintSeats(view);
  try { paintRating(view); } catch (err) {
    console.warn("pvp rating paint failed", err);
    const box = document.getElementById("pvpResultRatingBox");
    if (box) box.hidden = true;
  }
  paintIdentity("pvpResult", view);
  const pan = document.querySelector("#pvpResultScreen .pvp-chart-pan");
  let bestPoints = null;
  if (intraday) {
    paintIntradayExtra(view);
  } else {
    paintReplay(view);
    if (pan) pan.hidden = isUnplayedAbort(view);
    try { bestPoints = paintAnalysis(view); } catch {
      const node = document.getElementById("pvpResultAnalysis");
      if (node) node.innerHTML = "<p>复盘分析暂时不可用，胜负和奖励不受影响。</p>";
    }
  }
  wireWin();
  showSettle(view, celebrate);
  wireReport(view);
  wireGifts(view);
  wireBlock(view);
  if (again) {
    again.hidden = !view?.opponent?.userId;
    again.dataset.userId = view?.opponent?.userId ? String(view.opponent.userId) : "";
    again.onclick = () => {
      loadChunk(() => import("./lobby.js"))
        .then((mod) => mod.challengeFromResult(again.dataset.userId, again.dataset.mode || "daily"))
        .catch(() => {});
    };
  }
  wireShareImage();
  if (!intraday) paintChart(view, bestPoints).catch(() => {});
  return bestPoints;
}

/** 保存分享图: icon-only ctl-share-save next to 再次约战. Reads the currently shown view. */
function wireShareImage() {
  const button = document.getElementById("pvpResultShareImage");
  if (!button || button.dataset.wired === "1") return;
  button.dataset.wired = "1";
  button.addEventListener("click", async () => {
    if (button.dataset.busy === "1" || !shown) return;
    button.dataset.busy = "1";
    const view = shown;
    let setCtlState = null;
    try {
      ({ setCtlState } = await loadChunk(() => import("../controls.js")));
      setCtlState(button, "loading", { syncImg: false });
      const mod = await loadChunk(() => import("../share-image.js"));
      await mod.savePvpShareImage(view);
    } catch (err) {
      console.warn("pvp share image failed", err);
    } finally {
      button.dataset.busy = "0";
      button.disabled = false;
      if (setCtlState) setCtlState(button, "default", { syncImg: false, clearDisabled: true });
    }
  });
}

function marketMissing(view) {
  const settled = view?.status === "settled" || view?.status === "aborted";
  if (!settled || !view?.matchId) return false;
  const completed = view?.terminal?.type === "completed";
  const bars = view?.market?.bars;
  return completed && (!Array.isArray(bars) || bars.length < 30);
}

let balanceSyncedFor = "";

/** Settlement moved coins server-side; repaint the header chip now, not on lobby return. */
function syncHeaderBalance(view) {
  const key = view?.matchId ? `${view.matchId}:${view.status}` : "";
  if (!key || key === balanceSyncedFor) return;
  if (view.status !== "settled" && view.status !== "aborted") return;
  balanceSyncedFor = key;
  try { refreshJiuCoinStatus()?.catch?.(() => {}); } catch { /* chrome refresh is best effort */ }
}

export function showPvpResult(view, { celebrate = false } = {}) {
  destroyChart();
  shown = view || null;
  syncHeaderBalance(view);
  prepareScreen(Route.PVP_RESULT);
  activateScreen(Route.PVP_RESULT);
  setRouteHash(Route.PVP_RESULT);
  if (view?.matchId) {
    try { history.replaceState(null, "", `#/pvp/${view.matchId}`); } catch { /* ignore */ }
  }
  paintResultBody(view, { celebrate });
  // 刚打完的对局（celebrate）赢了才弹「获得韭币」；翻看历史对局、平局/取消退款都不弹
  if (celebrate) {
    Promise.all([import("../coin-gain-pure.js"), import("../jiu-coin.js")])
      .then(([{ pvpGain }, { announceCoinGain }]) => {
        const gain = pvpGain(view);
        if (gain) return announceCoinGain(gain);
      })
      .catch(() => {});
  }
  // Completed matches must carry all 30 bars. If the first payload omitted them,
  // refetch once so 段位分 / 复盘 / K 线 do not stay blank.
  if (marketMissing(view)) {
    const matchId = view.matchId;
    pvpFetch(`/pvp/matches/${encodeURIComponent(matchId)}`)
      .then(({ data }) => {
        if (!data || shown?.matchId !== matchId) return;
        shown = data;
        destroyChart();
        paintResultBody(data, { celebrate: false });
      })
      .catch((err) => { console.warn("pvp result refetch failed", err); });
  }
}

export async function openPvpMatch(matchId) {
  const auth = await whenAuthReady();
  if (!auth.user) {
    openAuthModal("login");
    return;
  }
  const { data } = await pvpFetch(`/pvp/matches/${encodeURIComponent(matchId)}`);
  if (data.status === "settled" || data.status === "aborted") {
    showPvpResult(data);
    return;
  }
  const room = await loadChunk(() => import("./room.js"));
  room.showPvpRoom(matchId, data);
}
