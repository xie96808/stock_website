/**
 * Compact K-line zoom bar: − / range / +.
 * The slider changes the visible span and keeps the current right edge,
 * so the latest bars stay in view. Wheel and pinch stay in sync through datazoom.
 */

export const ZOOM_STEP = 8;

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Slider 0 = fully zoomed out, 100 = tightest span. */
export function spanFromSlider(value, minSpan = 8) {
  const min = clamp(Number(minSpan) || 8, 1, 100);
  const t = clamp(Number(value) || 0, 0, 100) / 100;
  return 100 - t * (100 - min);
}

export function sliderFromSpan(span, minSpan = 8) {
  const min = clamp(Number(minSpan) || 8, 1, 100);
  const room = 100 - min;
  if (!(room > 0)) return 0;
  return clamp(((100 - clamp(Number(span) || 100, min, 100)) / room) * 100, 0, 100);
}

/** Keep the current right edge when the span changes. */
export function windowForSpan(start, end, nextSpan, minSpan = 8) {
  const span = clamp(Number(nextSpan) || 100, minSpan, 100);
  let nextEnd = clamp(Number(end) || 100, span, 100);
  let nextStart = nextEnd - span;
  if (nextStart < 0) {
    nextStart = 0;
    nextEnd = span;
  }
  return [nextStart, nextEnd];
}

function readWindow(chart) {
  try {
    const dz = chart.getOption()?.dataZoom?.[0];
    const start = Number(dz?.start);
    const end = Number(dz?.end);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) return [start, end];
  } catch (_) { /* chart may already be disposed */ }
  return [0, 100];
}

function readMinSpan(chart, fallback) {
  try {
    const dz = chart.getOption()?.dataZoom?.[0];
    const min = Number(dz?.minSpan);
    if (Number.isFinite(min) && min > 0) return min;
  } catch (_) { /* ignore */ }
  return fallback;
}

/**
 * Mount or refresh the zoom bar under `host`.
 * Returns the bar API, or null when the host / chart is missing.
 */
export function bindKlineZoomBar(host, chart, { minSpan = 8 } = {}) {
  if (!host || !chart || typeof document === "undefined") return null;
  const anchor = host.closest?.(".chart-stage") || host;
  let bar = anchor.nextElementSibling;
  if (!bar || !bar.classList?.contains("kline-zoom-bar")) {
    bar = document.createElement("div");
    bar.className = "kline-zoom-bar";
    bar.innerHTML =
      '<button type="button" class="kline-zoom-btn" data-zoom-dir="out" aria-label="缩小">−</button>' +
      '<input class="kline-zoom-range" type="range" min="0" max="100" step="1" value="0" aria-label="缩放条">' +
      '<button type="button" class="kline-zoom-btn" data-zoom-dir="in" aria-label="放大">+</button>';
    anchor.insertAdjacentElement("afterend", bar);
  }

  const range = bar.querySelector(".kline-zoom-range");
  const outBtn = bar.querySelector('[data-zoom-dir="out"]');
  const inBtn = bar.querySelector('[data-zoom-dir="in"]');
  let applying = false;

  const syncFromChart = () => {
    if (!chart || chart.isDisposed?.()) return;
    const [start, end] = readWindow(chart);
    const min = readMinSpan(chart, minSpan);
    range.value = String(Math.round(sliderFromSpan(end - start, min)));
  };

  const applySlider = (value) => {
    if (!chart || chart.isDisposed?.()) return;
    const min = readMinSpan(chart, minSpan);
    const [start, end] = readWindow(chart);
    const [nextStart, nextEnd] = windowForSpan(start, end, spanFromSlider(value, min), min);
    applying = true;
    chart.dispatchAction({ type: "dataZoom", start: nextStart, end: nextEnd });
    applying = false;
    range.value = String(Math.round(sliderFromSpan(nextEnd - nextStart, min)));
  };

  if (bar.dataset.wired !== "1") {
    bar.dataset.wired = "1";
    range.addEventListener("input", () => applySlider(range.value));
    outBtn.addEventListener("click", () => applySlider(Number(range.value) - ZOOM_STEP));
    inBtn.addEventListener("click", () => applySlider(Number(range.value) + ZOOM_STEP));
  }

  if (chart.__klineZoomBarOff) chart.__klineZoomBarOff();
  const onZoom = () => {
    if (!applying) syncFromChart();
  };
  chart.on("datazoom", onZoom);
  chart.__klineZoomBarOff = () => {
    try { chart.off("datazoom", onZoom); } catch (_) { /* disposed */ }
  };

  bar.hidden = !!host.hidden;
  syncFromChart();
  host.__klineZoomBar = {
    el: bar,
    sync: syncFromChart,
    setHidden(hidden) {
      bar.hidden = !!hidden;
    },
  };
  return host.__klineZoomBar;
}

export function setKlineZoomBarHidden(host, hidden) {
  const bar = host?.__klineZoomBar;
  if (bar) {
    bar.setHidden(hidden);
    return;
  }
  const anchor = host?.closest?.(".chart-stage") || host;
  if (anchor?.nextElementSibling?.classList?.contains("kline-zoom-bar")) {
    anchor.nextElementSibling.hidden = !!hidden;
  }
}
