/**
 * 分时结算页「深度复盘」：解锁后拖动已有买卖点，只做本地模拟。
 * 单机结算页与分时对战结算页共用这一套控件与站内热评。
 */
import { INTRADAY_TIMES, calcIntradayGrade, centsToYuan } from "../shared/intraday.js";
import {
  INTRADAY_REVIEW_PRICE,
  findBestTradeIndex,
  intradayReviewCommentary,
  intradayReviewProBreakdown,
  legalReviewIndices,
  pickDefaultReviewTrade,
  reviewGradeJump,
  reviewHeadline,
  simulateMovedTrade,
  snapReviewIndex,
} from "../shared/intradayReview.js";
import { coinAmountHtml } from "./unit-icons.js";
import { coinIconHtml } from "./icon-art.js";
import { parseApiResponse } from "./auth-http.js";
import { getAuthState, showToast } from "./auth.js";
import { showStampToast } from "./controls.js";
import { refreshJiuCoinStatus } from "./jiu-coin.js";

const REVIEW_SEL = {
  box: '[data-review="box"]',
  locked: '[data-review="locked"]',
  open: '[data-review="open"]',
  headline: '[data-review="headline"]',
  unlock: '[data-review="unlock"]',
  unlockLabel: '[data-review="unlockLabel"]',
  switcher: '[data-review="switch"]',
  best: '[data-review="best"]',
  actualLabel: '[data-review="actualLabel"]',
  simLabel: '[data-review="simLabel"]',
  actualValue: '[data-review="actualValue"]',
  simValue: '[data-review="simValue"]',
  deltaValue: '[data-review="deltaValue"]',
  slider: '[data-review="slider"]',
  timeStart: '[data-review="timeStart"]',
  timeEnd: '[data-review="timeEnd"]',
  suggest: '[data-review="suggest"]',
};

const REVIEW_ID = {
  box: "intradayReview",
  locked: "intradayReviewLocked",
  open: "intradayReviewOpen",
  headline: "intradayReviewHeadline",
  unlock: "intradayReviewUnlock",
  unlockLabel: "intradayReviewUnlockLabel",
  switcher: "intradayReviewSwitch",
  best: "intradayReviewBest",
  actualLabel: "intradayReviewActualLabel",
  simLabel: "intradayReviewSimLabel",
  actualValue: "intradayReviewActualValue",
  simValue: "intradayReviewSimValue",
  deltaValue: "intradayReviewDeltaValue",
  slider: "intradayReviewSlider",
  timeStart: "intradayReviewTimeStart",
  timeEnd: "intradayReviewTimeEnd",
  suggest: "intradaySuggest",
};

function scopeOf(root) {
  return root || (typeof document !== "undefined" ? document : null);
}

function el(root, key) {
  const scope = scopeOf(root);
  if (!scope) return null;
  if (root) return scope.querySelector(REVIEW_SEL[key]);
  return document.getElementById(REVIEW_ID[key]) || scope.querySelector(REVIEW_SEL[key]);
}

function authHeaders() {
  const auth = getAuthState();
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (auth.csrfToken) headers["X-CSRF-Token"] = auth.csrfToken;
  return headers;
}

async function postUnlock(play, unlockUrl) {
  const url = typeof unlockUrl === "function"
    ? unlockUrl(play)
    : (unlockUrl || `/api/v1/intraday/sessions/${encodeURIComponent(play.sessionId)}/review`);
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: authHeaders(),
    body: "{}",
  });
  return parseApiResponse(res);
}

function toneClass(n) {
  if (n > 0) return "positive";
  if (n < 0) return "negative";
  return "neutral";
}

function formatPp(pp) {
  if (!Number.isFinite(pp)) return "--";
  const rounded = Math.round(pp * 100) / 100;
  const n = Object.is(rounded, -0) ? 0 : rounded;
  const body = Math.abs(n).toFixed(2);
  if (n > 0) return `+${body}`;
  if (n < 0) return `-${body}`;
  return "0.00";
}

function signedCoin(n) {
  const v = Number(n) || 0;
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return coinAmountHtml(Math.abs(v), { size: 13, sign });
}

function tradeSideLabel(side, simulated) {
  if (simulated) return side === "buy" ? "模拟买入" : "模拟卖出";
  return side === "buy" ? "实际买入" : "实际卖出";
}

function paintUnlockLabel(root) {
  const label = el(root, "unlockLabel");
  if (!label) return;
  label.innerHTML = `解锁复盘 · ${coinAmountHtml(INTRADAY_REVIEW_PRICE, { size: 14 })}`;
}

function hideReview(root) {
  const box = el(root, "box");
  if (box) box.hidden = true;
}

function showInsufficientToast() {
  const toast = showStampToast("", "error");
  toast.innerHTML = `${coinIconHtml({ size: 14 })}余额不足`;
}

export function reviewChartOverlay(play) {
  const review = play && play.review;
  if (!review || !review.unlocked) return null;
  const trade = play.pos.trades[review.tradeIndex];
  if (!trade) return null;
  const sim = review.sim;
  if (!sim || !sim.ok) return null;
  return {
    side: trade.side,
    actualIndex: trade.index,
    simIndex: sim.snappedIndex,
    simPriceCents: sim.priceCents,
  };
}

function currentSim(play) {
  const review = play.review;
  return simulateMovedTrade({
    bars: play.bars,
    prevCloseCents: play.pos.prevCloseCents,
    stake: play.stake,
    trades: play.pos.trades,
    tradeIndex: review.tradeIndex,
    newBarIndex: review.barIndex,
  });
}

function paintOpen(play, root) {
  const trades = play.pos.trades;
  const review = play.review;
  const trade = trades[review.tradeIndex];
  const sim = currentSim(play);
  review.sim = sim;
  if (sim.ok) review.barIndex = sim.snappedIndex;

  const switcher = el(root, "switcher");
  if (switcher) {
    const many = trades.length > 1;
    switcher.hidden = false;
    const copy = many
      ? `第 ${review.tradeIndex + 1}/${trades.length} 笔 · 换一笔`
      : `第 1/1 笔`;
    const label = switcher.querySelector(".ctl-label");
    if (label) label.textContent = copy;
    else switcher.textContent = copy;
  }

  const actualLabel = el(root, "actualLabel");
  const simLabel = el(root, "simLabel");
  if (actualLabel) actualLabel.textContent = tradeSideLabel(trade.side, false);
  if (simLabel) simLabel.textContent = tradeSideLabel(trade.side, true);

  const actualValue = el(root, "actualValue");
  const simValue = el(root, "simValue");
  if (actualValue) {
    actualValue.textContent = `${INTRADAY_TIMES[trade.index] || "--"}  ${centsToYuan(trade.priceCents)}`;
  }
  if (simValue && sim.ok) {
    simValue.textContent = `${INTRADAY_TIMES[sim.snappedIndex] || "--"}  ${centsToYuan(sim.priceCents)}`;
  }

  const delta = el(root, "deltaValue");
  if (delta && sim.ok) {
    const pp = formatPp(sim.tReturnDeltaPp);
    delta.className = `result-stat__value ${toneClass(sim.tReturnDeltaPp)}`;
    const jump = reviewGradeJump(sim.originalResult.tReturn, sim.simulatedResult.tReturn);
    const improved = calcIntradayGrade(sim.simulatedResult.tReturn).letter !== calcIntradayGrade(sim.originalResult.tReturn).letter;
    delta.innerHTML = `<span class="intraday-review-pp">${pp}</span>${signedCoin(sim.coinDelta)}<span class="intraday-review-grade${improved ? " is-up" : ""}">${jump}</span>`;
  }

  const slider = el(root, "slider");
  if (slider && sim.ok) {
    const legal = sim.legal;
    const min = legal.length ? legal[0] : 0;
    const max = legal.length ? legal[legal.length - 1] : play.bars.length - 1;
    slider.min = String(min);
    slider.max = String(max);
    slider.value = String(sim.snappedIndex);
    slider.disabled = legal.length <= 1;
  }
  const start = el(root, "timeStart");
  const end = el(root, "timeEnd");
  if (start) start.textContent = INTRADAY_TIMES[Number(slider && slider.min) || 0] || "09:31";
  if (end) {
    const last = Number(slider && slider.max);
    end.textContent = INTRADAY_TIMES[Number.isInteger(last) ? last : play.bars.length - 1] || "15:00";
  }
}

export function paintIntradaySuggest(play, { root } = {}) {
  const box = el(root, "suggest");
  if (!box || !play) return;
  const auth = getAuthState();
  const commentary = intradayReviewCommentary({
    bars: play.bars,
    prevCloseCents: play.pos.prevCloseCents,
    trades: play.pos.trades,
    playerNickname: play.playerNickname || (auth && auth.user && auth.user.nickname),
    guest: play.guest != null ? play.guest : !(auth && auth.user),
  });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const unlocked = !!(play.review && play.review.unlocked);
  const floors = (commentary.comments || []).map((c) => {
    const op = c.op ? `<span class="intraday-guba-op">楼主</span>` : "";
    const reply = c.reply ? `<span class="intraday-guba-reply">回复</span>` : "";
    return `<div class="intraday-guba-floor">${op}${reply}<b class="intraday-guba-nick">${esc(c.nick)}</b><span class="intraday-guba-text">：${esc(c.text)}</span></div>`;
  }).join("");
  let html = `<p class="intraday-suggest-head">${esc(commentary.header)}</p><div class="intraday-guba-thread">${floors}</div>`;
  if (unlocked) {
    const pro = intradayReviewProBreakdown({
      bars: play.bars,
      prevCloseCents: play.pos.prevCloseCents,
      stake: play.stake,
      trades: play.pos.trades,
      tradeIndex: play.review.tradeIndex,
    });
    html += `<div class="intraday-suggest-pro"><p>${esc(pro.planText)}</p><p>${esc(pro.captureText)}</p><p>${esc(pro.vwapText)}</p></div>`;
  }
  box.innerHTML = html;
}

export function paintIntradayReview(play, { onChart, onSim, root } = {}) {
  const box = el(root, "box");
  if (!box) return;
  const trades = play && play.pos && Array.isArray(play.pos.trades) ? play.pos.trades : [];
  paintIntradaySuggest(play, { root });
  if (!play || play.settleError || play.phase !== "settled" || !trades.length || !play.sessionId) {
    hideReview(root);
    return;
  }
  box.hidden = false;
  paintUnlockLabel(root);
  const locked = el(root, "locked");
  const open = el(root, "open");
  const headline = el(root, "headline");
  if (headline) headline.textContent = reviewHeadline(trades);

  if (!play.review || !play.review.unlocked) {
    if (locked) locked.hidden = false;
    if (open) open.hidden = true;
    if (typeof onSim === "function") onSim(null);
    return;
  }
  if (locked) locked.hidden = true;
  if (open) open.hidden = false;
  paintOpen(play, root);
  paintIntradaySuggest(play, { root });
  if (typeof onChart === "function") onChart();
  if (typeof onSim === "function") onSim(play.review.sim);
}

export function bindIntradayReview({ getPlay, onChart, onSim, root, unlockUrl } = {}) {
  const unlock = el(root, "unlock");
  const slider = el(root, "slider");
  const switcher = el(root, "switcher");
  const bestBtn = el(root, "best");

  if (unlock && unlock.dataset.bound !== "1") {
    unlock.dataset.bound = "1";
    unlock.addEventListener("click", async () => {
      const play = getPlay();
      if (!play || !play.sessionId || play.reviewBusy) return;
      play.reviewBusy = true;
      unlock.disabled = true;
      try {
        const res = await postUnlock(play, unlockUrl);
        if (getPlay() !== play) return;
        play.review = play.review || {};
        play.review.unlocked = true;
        const input = {
          bars: play.bars,
          prevCloseCents: play.pos.prevCloseCents,
          stake: play.stake,
          trades: play.pos.trades,
        };
        play.review.tradeIndex = pickDefaultReviewTrade(input);
        play.review.barIndex = play.pos.trades[play.review.tradeIndex].index;
        paintIntradayReview(play, { onChart, onSim, root });
        try { await refreshJiuCoinStatus(); } catch { /* chip catches up */ }
        if (res.data && res.data.alreadyUnlocked) {
          /* already paid for this session */
        }
      } catch (err) {
        if (err && err.code === "INSUFFICIENT_FUNDS") showInsufficientToast();
        else showToast((err && err.message) || "没能解锁复盘", "error");
      } finally {
        play.reviewBusy = false;
        unlock.disabled = false;
      }
    });
  }

  if (slider && slider.dataset.bound !== "1") {
    slider.dataset.bound = "1";
    const onSlide = () => {
      const play = getPlay();
      if (!play || !play.review || !play.review.unlocked) return;
      const legal = legalReviewIndices({
        bars: play.bars,
        prevCloseCents: play.pos.prevCloseCents,
        trades: play.pos.trades,
        tradeIndex: play.review.tradeIndex,
      });
      play.review.barIndex = snapReviewIndex(Number(slider.value), legal);
      paintIntradayReview(play, { onChart, onSim, root });
    };
    slider.addEventListener("input", onSlide);
    slider.addEventListener("change", onSlide);
  }

  if (switcher && switcher.dataset.bound !== "1") {
    switcher.dataset.bound = "1";
    switcher.addEventListener("click", () => {
      const play = getPlay();
      if (!play || !play.review || !play.review.unlocked) return;
      const n = play.pos.trades.length;
      if (n < 2) return;
      play.review.tradeIndex = (play.review.tradeIndex + 1) % n;
      play.review.barIndex = play.pos.trades[play.review.tradeIndex].index;
      paintIntradayReview(play, { onChart, onSim, root });
    });
  }

  if (bestBtn && bestBtn.dataset.bound !== "1") {
    bestBtn.dataset.bound = "1";
    bestBtn.addEventListener("click", () => {
      const play = getPlay();
      if (!play || !play.review || !play.review.unlocked) return;
      const best = findBestTradeIndex({
        bars: play.bars,
        prevCloseCents: play.pos.prevCloseCents,
        stake: play.stake,
        trades: play.pos.trades,
        tradeIndex: play.review.tradeIndex,
      });
      if (best == null) return;
      play.review.barIndex = best;
      paintIntradayReview(play, { onChart, onSim, root });
    });
  }
}

export function resetIntradayReview(play, { root } = {}) {
  if (play) play.review = null;
  hideReview(root);
}

export function ensureReviewUnlocked(play) {
  if (!play || !play.review || !play.review.unlocked) return;
  if (Number.isInteger(play.review.tradeIndex) && play.pos.trades[play.review.tradeIndex]) return;
  const input = {
    bars: play.bars,
    prevCloseCents: play.pos.prevCloseCents,
    stake: play.stake,
    trades: play.pos.trades,
  };
  play.review.tradeIndex = pickDefaultReviewTrade(input);
  play.review.barIndex = play.pos.trades[play.review.tradeIndex].index;
}

export { intradayReviewCardMarkup } from "./intraday-review-markup.js";
