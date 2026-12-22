/**
 * 分时结算页「深度复盘」：解锁后拖动已有买卖点，只做本地模拟。
 */
import { INTRADAY_TIMES, centsToYuan } from "../shared/intraday.js";
import {
  INTRADAY_REVIEW_PRICE,
  legalReviewIndices,
  pickDefaultReviewTrade,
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
    switcher.hidden = !many;
    const copy = many ? `第 ${review.tradeIndex + 1}/${trades.length} 笔 · 换一笔` : "";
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
    delta.innerHTML = `<span class="intraday-review-pp">${pp}</span>${signedCoin(sim.coinDelta)}`;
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

export function paintIntradayReview(play, { onChart } = {}) {
  const box = $("intradayReview");
  if (!box) return;
  const trades = play && play.pos && Array.isArray(play.pos.trades) ? play.pos.trades : [];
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
    return;
  }
  if (locked) locked.hidden = true;
  if (open) open.hidden = false;
  paintOpen(play);
  if (typeof onChart === "function") onChart();
}

export function bindIntradayReview({ getPlay, onChart }) {
  const unlock = $("intradayReviewUnlock");
  const slider = $("intradayReviewSlider");
  const switcher = $("intradayReviewSwitch");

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
        paintIntradayReview(play, { onChart });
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
      paintIntradayReview(play, { onChart });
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
      paintIntradayReview(play, { onChart });
    });
  }
}

export function resetIntradayReview(play) {
  if (play) play.review = null;
  hideReview();
}
