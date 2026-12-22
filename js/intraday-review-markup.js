/** Shared deep-review card markup. DOM-free so settlement tests can render it. */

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

/** Shared card markup. PVP omits the single-player ids so both screens can coexist. */
export function intradayReviewCardMarkup({ withIds = false } = {}) {
  const id = (name) => (withIds ? ` id="${REVIEW_ID[name]}"` : "");
  return `<section class="intraday-review" data-review="box"${id("box")} hidden aria-label="深度复盘">
    <div class="intraday-review-locked" data-review="locked"${id("locked")}>
      <h3 class="intraday-review-headline" data-review="headline"${id("headline")}>如果换个时机出手，能多赚多少？</h3>
      <button type="button" class="play-again-btn result-act result-act--primary ctl ctl-primary" data-ctl-kind="primary" data-state="default" data-review="unlock"${id("unlock")}>
        <span class="ctl-label" data-review="unlockLabel"${id("unlockLabel")}>解锁复盘 · 20</span>
      </button>
    </div>
    <div class="intraday-review-open" data-review="open"${id("open")} hidden>
      <div class="intraday-review-toolbar">
        <button type="button" class="intraday-review-switch ctl ctl-secondary" data-ctl-kind="secondary" data-state="default" data-review="switch"${id("switcher")}>
          <span class="ctl-label">第 1/1 笔</span>
        </button>
        <button type="button" class="intraday-review-best ctl ctl-secondary" data-ctl-kind="secondary" data-state="default" data-review="best"${id("best")}>
          <span class="ctl-label">看最优</span>
        </button>
      </div>
      <div class="result-stats-grid intraday-review-grid">
        <div class="result-stat">
          <div class="result-stat__label" data-review="actualLabel"${id("actualLabel")}>实际卖出</div>
          <div class="result-stat__value" data-review="actualValue"${id("actualValue")}>—</div>
        </div>
        <div class="result-stat">
          <div class="result-stat__label" data-review="simLabel"${id("simLabel")}>模拟卖出</div>
          <div class="result-stat__value" data-review="simValue"${id("simValue")}>—</div>
        </div>
        <div class="result-stat">
          <div class="result-stat__label">收益变化</div>
          <div class="result-stat__value" data-review="deltaValue"${id("deltaValue")}>—</div>
        </div>
      </div>
      <div class="intraday-review-slider">
        <span class="intraday-review-time" data-review="timeStart"${id("timeStart")}>09:31</span>
        <input type="range" data-review="slider"${id("slider")} min="0" max="237" step="1" value="0" aria-label="模拟买卖时机">
        <span class="intraday-review-time" data-review="timeEnd"${id("timeEnd")}>15:00</span>
      </div>
    </div>
  </section>
  <div class="intraday-suggest" data-review="suggest"${id("suggest")}></div>`;
}
