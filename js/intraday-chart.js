/**
 * ECharts option for the intraday line + volume. Prices are yuan.
 * The option never includes the stock name or the calendar date.
 *
 * Playback passes a fractional `progress`. The line tip moves between minute
 * closes; a fill is still the minute close (a vertex), drawn as 买 / 卖.
 * The current-price dot is its own series so it cannot replace those marks.
 * Indicators only see minute closes that have already finished.
 */

import { INTRADAY_AXIS_LABELS, INTRADAY_TIMES } from "../shared/intraday.js";
import { CLEAN_PRICE_BOTTOM, CLEAN_VOLUME_TOP } from "./kline-option.js";
import { bollinger, macd, rsi, vwapApprox } from "./intraday-indicators.js";

/** Two ultra-faint splits. The dashed 昨收 line stays the only strong horizontal. */
export const INTRADAY_SPLIT_COLOR = "rgba(90, 74, 58, 0.07)";
export const INTRADAY_SPLIT_NUMBER = 2;

/** PvP charts sit in a tall phone column: price takes the room, volume sits low. */
export const PVP_CHART_LAYOUT = Object.freeze({
  priceBottom: "18%",
  volumeTop: "84%",
  volumeLabelTop: "86.5%",
});

function hexToRgba(hex, alpha) {
  const raw = String(hex || "").trim();
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`;
  const m = /^#?([0-9a-f]{6})$/i.exec(raw);
  if (!m) return `rgba(47, 111, 159, ${alpha})`;
  const n = Number.parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function priceArea(color) {
  return {
    color: {
      type: "linear",
      x: 0,
      y: 0,
      x2: 0,
      y2: 1,
      colorStops: [
        { offset: 0, color: hexToRgba(color, 0.2) },
        { offset: 0.72, color: hexToRgba(color, 0.05) },
        { offset: 1, color: hexToRgba(color, 0.01) },
      ],
    },
  };
}

/** Axis ticks stay short. The HUD shows the exact price. */
export function formatAxisPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(0);
  if (abs >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

function yuan(cents) {
  return cents / 100;
}

/**
 * @returns {{
 *   points: number[][],
 *   tip: number[],
 *   tradeIndex: number,
 *   revealed: number,
 *   frac: number,
 *   settled: boolean,
 * }}
 * `revealed` is how many minute closes have finished (indicators may use them).
 * The tip may already be moving toward the next close; that close is not revealed.
 */
export function intradayFrameGeometry(bars, prevCloseCents, progress) {
  const n = bars.length;
  if (!n) return { points: [], tip: null, tradeIndex: -1, revealed: 0, frac: 0, settled: false };
  const p = Math.max(0, Math.min(n, Number(progress) || 0));
  const settled = p >= n && n > 0;
  if (settled) {
    const points = bars.map((row, i) => [i, yuan(row[0])]);
    const tip = points[points.length - 1] || [0, yuan(prevCloseCents)];
    return { points, tip, tradeIndex: n - 1, revealed: n, frac: 1, settled: true };
  }
  const tradeIndex = Math.min(n - 1, Math.floor(p));
  const frac = p - tradeIndex;
  const points = [];
  for (let i = 0; i < tradeIndex; i += 1) points.push([i, yuan(bars[i][0])]);
  const from = tradeIndex === 0 ? prevCloseCents : bars[tradeIndex - 1][0];
  const to = bars[tradeIndex][0];
  const tip = [tradeIndex === 0 ? 0 : tradeIndex - 1 + frac, (from + (to - from) * frac) / 100];
  if (frac > 0 || points.length === 0) points.push(tip);
  return { points, tip, tradeIndex, revealed: tradeIndex, frac, settled: false };
}

function volumeSeries(bars, geometry, prevCents, up, down) {
  const { tradeIndex, frac, settled } = geometry;
  return bars.map((row, i) => {
    let portion = null;
    if (settled || i < tradeIndex) portion = 1;
    else if (i === tradeIndex && frac > 0) portion = frac;
    if (portion == null) return null;
    const close = row[0];
    const prev = i === 0 ? prevCents : bars[i - 1][0];
    return {
      value: Math.max(0, Math.round(row[1] * portion)),
      itemStyle: { color: close >= prev ? up : down },
    };
  });
}

function tradeMarks(trades, indexLimit, colors) {
  return (trades || [])
    .filter((t) => Number.isInteger(t.index) && t.index <= indexLimit && t.index >= 0)
    .map((t) => ({
      coord: [t.index, yuan(t.priceCents)],
      name: t.side === "buy" ? "买" : "卖",
      symbol: "circle",
      symbolSize: 22,
      symbolOffset: t.side === "buy" ? [0, -6] : [0, 6],
      itemStyle: {
        color: t.side === "buy" ? colors.up : colors.down,
        borderColor: colors.paper,
        borderWidth: 2,
      },
      label: {
        show: true,
        formatter: t.side === "buy" ? "买" : "卖",
        color: "#fffef8",
        fontSize: 11,
        fontWeight: 700,
        position: "inside",
      },
    }));
}

function reviewSimMark(review, colors) {
  if (!review || !Number.isInteger(review.simIndex) || !Number.isInteger(review.simPriceCents)) return [];
  if (review.simIndex === review.actualIndex) return [];
  const buy = review.side === "buy";
  return [{
    coord: [review.simIndex, yuan(review.simPriceCents)],
    name: buy ? "拟买" : "拟卖",
    symbol: "circle",
    symbolSize: 22,
    symbolOffset: buy ? [0, -6] : [0, 6],
    itemStyle: {
      color: "transparent",
      borderColor: buy ? colors.up : colors.down,
      borderWidth: 2.2,
    },
    label: {
      show: true,
      formatter: buy ? "买" : "卖",
      color: buy ? colors.up : colors.down,
      fontSize: 11,
      fontWeight: 700,
      position: "inside",
    },
  }];
}

function reviewMarkArea(review, colors) {
  if (!review || !Number.isInteger(review.actualIndex) || !Number.isInteger(review.simIndex)) {
    return { silent: true, data: [] };
  }
  if (review.actualIndex === review.simIndex) return { silent: true, data: [] };
  const from = Math.min(review.actualIndex, review.simIndex);
  const to = Math.max(review.actualIndex, review.simIndex);
  const tint = colors.accent || colors.series || "#a24b2d";
  return {
    silent: true,
    itemStyle: { color: hexToRgba(tint, 0.12) },
    data: [[{ xAxis: from }, { xAxis: to }]],
  };
}

function lineOnPrice(name, values, color, extra = {}) {
  return {
    name,
    type: "line",
    data: values.map((v, i) => (v == null || !Number.isFinite(v) ? null : [i, v])),
    showSymbol: false,
    connectNulls: false,
    lineStyle: { color, width: extra.width || 1.2, type: extra.type || "solid" },
    itemStyle: { color },
    z: extra.z || 2,
    tooltip: { show: false },
  };
}

/**
 * @param {{
 *   bars: number[][],
 *   index?: number,
 *   progress?: number,
 *   prevCloseCents: number,
 *   trades?: { side: "buy"|"sell", index: number, priceCents: number }[],
 *   showNow?: boolean,
 *   zeroBaseline?: boolean,
 *   indicator?: ""|"avg"|"macd"|"rsi"|"boll",
 *   colors: { up: string, down: string, ink: string, mute: string, line: string, paper: string, series: string, accent?: string },
 * }} input
 */
export function buildIntradayOption(input) {
  const { bars, prevCloseCents, colors } = input;
  const showNow = input.showNow !== false;
  const indicator = input.indicator || "";
  const progress = Number.isFinite(input.progress)
    ? input.progress
    : Math.min(bars.length, (Number.isFinite(input.index) ? input.index : 0) + 1);
  const geometry = intradayFrameGeometry(bars, prevCloseCents, progress);
  // Live PvP passes only the revealed minutes, but the axis stays the full
  // session (238 slots). Future minutes stay empty; the line keeps its real spacing.
  const axisCount = Number.isInteger(input.axisCount) && input.axisCount >= bars.length
    ? input.axisCount
    : bars.length;
  const categories = INTRADAY_TIMES.slice(0, axisCount);
  const prev = yuan(prevCloseCents);
  const revealedCloses = bars.slice(0, geometry.revealed).map((row) => yuan(row[0]));
  const revealedVols = bars.slice(0, geometry.revealed).map((row) => row[1]);
  const osc = indicator === "macd" || indicator === "rsi";

  const ys = geometry.points.map((p) => p[1]);
  ys.push(prev);
  if (!geometry.settled && bars[geometry.tradeIndex]) ys.push(yuan(bars[geometry.tradeIndex][0]));

  let overlays = [];
  let oscSeries = [];
  if (indicator === "avg" && revealedCloses.length) {
    const avg = vwapApprox(revealedCloses, revealedVols);
    ys.push(...avg.filter((v) => v != null));
    overlays = [lineOnPrice("分时均价", avg, colors.accent || colors.ink, { width: 1.3, z: 2 })];
  } else if (indicator === "boll" && revealedCloses.length) {
    const bands = bollinger(revealedCloses);
    ys.push(...bands.upper.filter((v) => v != null), ...bands.lower.filter((v) => v != null));
    overlays = [
      lineOnPrice("BOLL上", bands.upper, colors.mute, { type: "dashed" }),
      lineOnPrice("BOLL中", bands.mid, colors.ink, { width: 1 }),
      lineOnPrice("BOLL下", bands.lower, colors.mute, { type: "dashed" }),
    ];
  } else if (indicator === "macd" && revealedCloses.length) {
    const m = macd(revealedCloses);
    oscSeries = [
      {
        name: "MACD",
        type: "bar",
        xAxisIndex: 2,
        yAxisIndex: 2,
        barMaxWidth: 4,
        tooltip: { show: false },
        data: m.hist.map((v, i) => (v == null ? null : {
          value: [i, v],
          itemStyle: { color: v >= 0 ? colors.up : colors.down },
        })),
      },
      {
        name: "DIF",
        type: "line",
        xAxisIndex: 2,
        yAxisIndex: 2,
        data: m.dif.map((v, i) => (v == null ? null : [i, v])),
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: colors.series, width: 1.1 },
        itemStyle: { color: colors.series },
        tooltip: { show: false },
      },
      {
        name: "DEA",
        type: "line",
        xAxisIndex: 2,
        yAxisIndex: 2,
        data: m.dea.map((v, i) => (v == null ? null : [i, v])),
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: colors.accent || colors.ink, width: 1.1 },
        itemStyle: { color: colors.accent || colors.ink },
        tooltip: { show: false },
      },
    ];
  } else if (indicator === "rsi" && revealedCloses.length) {
    const values = rsi(revealedCloses);
    oscSeries = [
      {
        name: "RSI",
        type: "line",
        xAxisIndex: 2,
        yAxisIndex: 2,
        data: values.map((v, i) => (v == null ? null : [i, v])),
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: colors.series, width: 1.2 },
        itemStyle: { color: colors.series },
        markLine: {
          symbol: "none",
          silent: true,
          data: [30, 70].map((y) => ({
            yAxis: y,
            label: { formatter: String(y), color: colors.mute, fontSize: 10 },
            lineStyle: { type: "dashed", color: colors.mute, width: 1 },
          })),
        },
        tooltip: { show: false },
      },
    ];
  }

  const span = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
  const pad = bars.length
    ? Math.max(span * 0.08, prev * 0.002, 0.01)
    : Math.max(Math.ceil(prev) / 100, 0.01);
  const yMin = Math.min(...ys) - pad;
  const yMax = Math.max(...ys) + pad;
  const xMax = Math.max(0, axisCount - 1);

  const markLineData = [];
  if (input.showPrevClose !== false) {
    markLineData.push({
      yAxis: prev,
      label: {
        formatter: input.zeroBaseline ? (bars.length ? "0.00%" : `昨收 ${prev.toFixed(2)} · 0.00%`) : "昨收",
        position: "insideEndTop",
        distance: 4,
        color: colors.mute,
        fontSize: 11,
      },
      lineStyle: { type: "dashed", color: colors.mute, width: 1 },
    });
  }
  if (Array.isArray(input.extraMarkLines)) markLineData.push(...input.extraMarkLines);
  if (showNow && geometry.tip && !geometry.settled && !input.zeroBaseline) {
    markLineData.push({
      xAxis: geometry.tradeIndex,
      label: { formatter: "当前", color: colors.up, fontSize: 10 },
      lineStyle: { color: colors.up, width: 1 },
    });
  }

  const gridTop = Number.isFinite(input.gridTop) ? input.gridTop : 16;
  const priceBottom = input.priceBottom || CLEAN_PRICE_BOTTOM;
  const volumeTop = input.volumeTop || CLEAN_VOLUME_TOP;
  const volumeLabelTop = osc ? "57%" : (input.volumeLabelTop || "80%");
  const splitColor = colors.split || INTRADAY_SPLIT_COLOR;
  const grids = osc
    ? [
      { left: 52, right: 12, top: gridTop, bottom: "48%" },
      { left: 52, right: 12, top: "56%", height: "14%" },
      { left: 52, right: 12, top: "74%", bottom: 16 },
    ]
    : [
      { left: 52, right: 12, top: gridTop, bottom: priceBottom },
      { left: 52, right: 12, top: volumeTop, bottom: 6 },
    ];

  const xAxes = [
    {
      type: "value",
      min: 0,
      max: xMax,
      axisLabel: { show: false },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: colors.line } },
      splitLine: { show: false },
    },
    {
      type: "category",
      data: categories,
      position: "bottom",
      boundaryGap: false,
      axisLabel: {
        color: colors.mute,
        fontSize: 10,
        interval: 0,
        formatter: (_val, idx) => INTRADAY_AXIS_LABELS[idx] || "",
      },
      axisTick: { show: false },
      axisLine: { show: false },
      axisPointer: { show: false },
    },
    {
      type: "category",
      gridIndex: 1,
      data: categories,
      boundaryGap: false,
      axisLabel: { show: false },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: colors.line } },
    },
  ];
  const yAxes = [
    {
      scale: true,
      min: yMin,
      max: yMax,
      axisLabel: {
        color: colors.mute,
        fontSize: 10,
        showMinLabel: bars.length > 0,
        showMaxLabel: bars.length > 0,
        formatter: formatAxisPrice,
      },
      splitNumber: INTRADAY_SPLIT_NUMBER,
      splitLine: { show: !input.zeroBaseline, lineStyle: { color: splitColor, width: 1 } },
      minorSplitLine: { show: false },
      axisLine: { show: false },
    },
    {
      gridIndex: 1,
      scale: true,
      axisLabel: { show: false },
      splitLine: { show: false },
      axisLine: { show: false },
      axisTick: { show: false },
    },
  ];
  if (osc) {
    xAxes.push({
      type: "value",
      gridIndex: 2,
      min: 0,
      max: xMax,
      axisLabel: { show: false },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: colors.line } },
      splitLine: { show: false },
    });
    yAxes.push({
      gridIndex: 2,
      scale: indicator !== "rsi",
      min: indicator === "rsi" ? 0 : undefined,
      max: indicator === "rsi" ? 100 : undefined,
      axisLabel: {
        show: true,
        color: colors.mute,
        fontSize: 10,
        formatter: (v) => (indicator === "rsi" ? String(Math.round(v)) : formatAxisPrice(v)),
      },
      splitNumber: INTRADAY_SPLIT_NUMBER,
      splitLine: { show: true, lineStyle: { color: splitColor, width: 1 } },
      minorSplitLine: { show: false },
      axisLine: { show: false },
    });
    oscSeries.forEach((s) => {
      s.xAxisIndex = 3;
      s.yAxisIndex = 2;
    });
  }

  const timeAt = (x) => {
    const i = Math.max(0, Math.min(categories.length - 1, Math.round(Number(x))));
    return categories[i] || "";
  };

  return {
    animation: false,
    animationDuration: 0,
    animationDurationUpdate: 0,
    backgroundColor: "transparent",
    grid: grids,
    graphic: [{
      type: "text",
      silent: true,
      left: osc ? 56 : 4,
      top: volumeLabelTop,
      style: { text: "成交量", fill: colors.mute, fontSize: 10 },
    }],
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line" },
      formatter(params) {
        const list = Array.isArray(params) ? params : [params];
        const priceRow = list.find((p) => p.seriesName === "价格");
        const volRow = list.find((p) => p.seriesName === "成交量");
        const rawX = priceRow
          ? (Array.isArray(priceRow.data) ? priceRow.data[0] : priceRow.axisValue)
          : (list[0] ? list[0].axisValue : 0);
        const time = timeAt(rawX);
        const px = priceRow && Array.isArray(priceRow.data) ? Number(priceRow.data[1]).toFixed(2) : "--";
        const vol = volRow && volRow.data != null
          ? (typeof volRow.data === "object" ? volRow.data.value : volRow.data)
          : null;
        return `${time}<br/>价格 ${px}${vol == null ? "" : `<br/>成交量 ${vol}`}`;
      },
    },
    xAxis: xAxes,
    yAxis: yAxes,
    series: [
      {
        name: "价格",
        type: "line",
        data: geometry.points,
        showSymbol: false,
        lineStyle: { color: colors.series, width: 1.6 },
        areaStyle: priceArea(colors.series),
        itemStyle: { color: colors.series },
        markLine: {
          symbol: "none",
          silent: true,
          data: markLineData,
        },
        markPoint: {
          data: tradeMarks(input.trades, geometry.tradeIndex, colors)
            .concat(Array.isArray(input.extraMarks) ? input.extraMarks : [])
            .concat(reviewSimMark(input.review, colors)),
        },
        markArea: reviewMarkArea(input.review, colors),
        z: 3,
      },
      {
        name: "成交量",
        type: "bar",
        xAxisIndex: 2,
        yAxisIndex: 1,
        data: volumeSeries(bars, geometry, prevCloseCents, colors.up, colors.down),
        barMaxWidth: 10,
      },
      {
        name: "现价",
        type: "scatter",
        data: showNow && geometry.tip && !geometry.settled ? [geometry.tip] : [],
        symbol: "circle",
        symbolSize: 9,
        itemStyle: { color: colors.up, borderColor: colors.paper, borderWidth: 1.5 },
        z: 4,
        tooltip: { show: false },
      },
      ...overlays,
      ...oscSeries,
    ],
  };
}

/**
 * Per-frame update. Series styles stay put; only the moving data, the tip,
 * and the y range are written. Callers must not pass `notMerge: true`.
 */
export function intradaySeriesPatch(option) {
  const y0 = option?.yAxis?.[0] || {};
  return {
    animation: false,
    animationDuration: 0,
    animationDurationUpdate: 0,
    yAxis: [{ min: y0.min, max: y0.max }],
    series: (option?.series || []).map((s) => ({
      data: s.data,
      markLine: s.markLine,
      markPoint: s.markPoint,
      markArea: s.markArea,
    })),
  };
}
