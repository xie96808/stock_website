/**
 * 分时结算页「深度复盘」：解锁后拖动已有买卖点，只做本地模拟。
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

const $ = (id) => document.getElementById(id);

function authHeaders() {
  const auth = getAuthState();
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (auth.csrfToken) headers["X-CSRF-Token"] = auth.csrfToken;
  return headers;
}

async function postUnlock(sessionId) {
  const res = await fetch(`/api/v1/intraday/sessions/${encodeURIComponent(sessionId)}/review`, {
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

function paintUnlockLabel() {
  const label = $("intradayReviewUnlockLabel");
  if (!label) return;
  label.innerHTML = `解锁复盘 · ${coinAmountHtml(INTRADAY_REVIEW_PRICE, { size: 14 })}`;
}

function hideReview() {
  const box = $("intradayReview");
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

function paintOpen(play) {
  const trades = play.pos.trades;
  const review = play.review;
  const trade = trades[review.tradeIndex];
  const sim = currentSim(play);
  review.sim = sim;
  if (sim.ok) review.barIndex = sim.snappedIndex;

  const switcher = $("intradayReviewSwitch");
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

  const actualLabel = $("intradayReviewActualLabel");
  const simLabel = $("intradayReviewSimLabel");
  if (actualLabel) actualLabel.textContent = tradeSideLabel(trade.side, false);
  if (simLabel) simLabel.textContent = tradeSideLabel(trade.side, true);

  const actualValue = $("intradayReviewActualValue");
  const simValue = $("intradayReviewSimValue");
  if (actualValue) {
    actualValue.textContent = `${INTRADAY_TIMES[trade.index] || "--"}  ${centsToYuan(trade.priceCents)}`;
  }
  if (simValue && sim.ok) {
    simValue.textContent = `${INTRADAY_TIMES[sim.snappedIndex] || "--"}  ${centsToYuan(sim.priceCents)}`;
  }

  const delta = $("intradayReviewDeltaValue");
  if (delta && sim.ok) {
    const pp = formatPp(sim.tReturnDeltaPp);
    delta.className = `result-stat__value ${toneClass(sim.tReturnDeltaPp)}`;
    const jump = reviewGradeJump(sim.originalResult.tReturn, sim.simulatedResult.tReturn);
    const improved = calcIntradayGrade(sim.simulatedResult.tReturn).letter !== calcIntradayGrade(sim.originalResult.tReturn).letter;
    delta.innerHTML = `<span class="intraday-review-pp">${pp}</span>${signedCoin(sim.coinDelta)}<span class="intraday-review-grade${improved ? " is-up" : ""}">${jump}</span>`;
  }

  const slider = $("intradayReviewSlider");
  if (slider && sim.ok) {
    const legal = sim.legal;
    const min = legal.length ? legal[0] : 0;
    const max = legal.length ? legal[legal.length - 1] : play.bars.length - 1;
    slider.min = String(min);
    slider.max = String(max);
    slider.value = String(sim.snappedIndex);
    slider.disabled = legal.length <= 1;
  }
  const start = $("intradayReviewTimeStart");
  const end = $("intradayReviewTimeEnd");
  if (start) start.textContent = INTRADAY_TIMES[Number(slider && slider.min) || 0] || "09:31";
  if (end) {
    const last = Number(slider && slider.max);
    end.textContent = INTRADAY_TIMES[Number.isInteger(last) ? last : play.bars.length - 1] || "15:00";
  }
}

export function paintIntradaySuggest(play) {
  const box = $("intradaySuggest");
  if (!box || !play) return;
  const auth = getAuthState();
  const commentary = intradayReviewCommentary({
    bars: play.bars,
    prevCloseCents: play.pos.prevCloseCents,
    trades: play.pos.trades,
    playerNickname: auth && auth.user && auth.user.nickname,
    guest: !(auth && auth.user),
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

export function paintIntradayReview(play, { onChart, onSim } = {}) {
  const box = $("intradayReview");
  if (!box) return;
  const trades = play && play.pos && Array.isArray(play.pos.trades) ? play.pos.trades : [];
  paintIntradaySuggest(play);
  if (!play || play.settleError || play.phase !== "settled" || !trades.length || !play.sessionId) {
    hideReview();
    return;
  }
  box.hidden = false;
  paintUnlockLabel();
  const locked = $("intradayReviewLocked");
  const open = $("intradayReviewOpen");
  const headline = $("intradayReviewHeadline");
  if (headline) headline.textContent = reviewHeadline(trades);

  if (!play.review || !play.review.unlocked) {
    if (locked) locked.hidden = false;
    if (open) open.hidden = true;
    if (typeof onSim === "function") onSim(null);
    return;
  }
  if (locked) locked.hidden = true;
  if (open) open.hidden = false;
  paintOpen(play);
  paintIntradaySuggest(play);
  if (typeof onChart === "function") onChart();
  if (typeof onSim === "function") onSim(play.review.sim);
}

export function bindIntradayReview({ getPlay, onChart, onSim }) {
  bindIntradayReview.onSim = onSim;
  const unlock = $("intradayReviewUnlock");
  const slider = $("intradayReviewSlider");
  const switcher = $("intradayReviewSwitch");
  const bestBtn = $("intradayReviewBest");

  if (unlock && unlock.dataset.bound !== "1") {
    unlock.dataset.bound = "1";
    unlock.addEventListener("click", async () => {
      const play = getPlay();
      if (!play || !play.sessionId || play.reviewBusy) return;
      play.reviewBusy = true;
      unlock.disabled = true;
      try {
        const res = await postUnlock(play.sessionId);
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
        paintIntradayReview(play, { onChart, onSim: bindIntradayReview.onSim });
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
      paintIntradayReview(play, { onChart, onSim: bindIntradayReview.onSim });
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
      paintIntradayReview(play, { onChart, onSim: bindIntradayReview.onSim });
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
      paintIntradayReview(play, { onChart, onSim: bindIntradayReview.onSim });
    });
  }
}

export function resetIntradayReview(play) {
  if (play) play.review = null;
  hideReview();
}
