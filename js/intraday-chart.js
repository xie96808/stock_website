/**
 * ECharts option for the intraday line + volume. Prices are yuan.
 * The option never includes the stock name or the calendar date.
 */

import { INTRADAY_AXIS_LABELS, INTRADAY_TIMES } from "../shared/intraday.js";
import { CLEAN_PRICE_BOTTOM, CLEAN_VOLUME_TOP } from "./kline-option.js";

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

function closesUpTo(bars, index) {
  const out = [];
  const last = Math.min(index, bars.length - 1);
  for (let i = 0; i <= last; i += 1) out.push(yuan(bars[i][0]));
  return out;
}

function volumeUpTo(bars, index, prevCents, up, down) {
  const last = Math.min(index, bars.length - 1);
  return bars.map((row, i) => {
    if (i > last) return null;
    const close = row[0];
    const prev = i === 0 ? prevCents : bars[i - 1][0];
    return {
      value: row[1],
      itemStyle: { color: close >= prev ? up : down },
    };
  });
}

/**
 * @param {{
 *   bars: number[][],
 *   index: number,
 *   prevCloseCents: number,
 *   trades?: { side: "buy"|"sell", index: number, priceCents: number }[],
 *   showNow?: boolean,
 *   colors: { up: string, down: string, ink: string, mute: string, line: string, paper: string, series: string },
 * }} input
 */
export function buildIntradayOption(input) {
  const { bars, prevCloseCents, colors } = input;
  const index = Math.max(0, Math.min(bars.length - 1, input.index));
  const showNow = input.showNow !== false;
  const trades = input.trades || [];
  const prev = yuan(prevCloseCents);
  const categories = INTRADAY_TIMES;
  const price = closesUpTo(bars, index);
  const nowPrice = price[price.length - 1];
  const span = price.length ? Math.max(prev, ...price) - Math.min(prev, ...price) : 0;
  const pad = Math.max(span * 0.08, prev * 0.002, 0.01);
  const yMin = Math.min(prev, ...(price.length ? price : [prev])) - pad;
  const yMax = Math.max(prev, ...(price.length ? price : [prev])) + pad;

  const marks = trades
    .filter((t) => t.index <= index)
    .map((t) => ({
      coord: [categories[t.index], yuan(t.priceCents)],
      name: t.side === "buy" ? "买" : "卖",
      itemStyle: { color: t.side === "buy" ? colors.up : colors.down },
      label: {
        formatter: t.side === "buy" ? "买" : "卖",
        color: t.side === "buy" ? colors.up : colors.down,
        fontSize: 11,
        position: t.side === "buy" ? "top" : "bottom",
      },
    }));

  const markLineData = [
    {
      yAxis: prev,
      label: {
        formatter: "昨收",
        position: "insideEndTop",
        distance: 4,
        color: colors.mute,
        fontSize: 11,
      },
      lineStyle: { type: "dashed", color: colors.mute, width: 1 },
    },
  ];
  if (showNow) {
    markLineData.push({
      xAxis: categories[index],
      label: { formatter: "当前", color: colors.up, fontSize: 10 },
      lineStyle: { color: colors.up, width: 1 },
    });
  }

  return {
    animation: false,
    backgroundColor: "transparent",
    axisPointer: { link: [{ xAxisIndex: [0, 1] }] },
    grid: [
      { left: 52, right: 12, top: 16, bottom: CLEAN_PRICE_BOTTOM },
      { left: 52, right: 12, top: CLEAN_VOLUME_TOP, bottom: 8 },
    ],
    graphic: [{
      type: "text",
      silent: true,
      left: 56,
      top: "80%",
      style: { text: "成交量", fill: colors.mute, fontSize: 10 },
    }],
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line" },
      formatter(params) {
        const list = Array.isArray(params) ? params : [params];
        const time = list[0] ? list[0].axisValue : "";
        const priceRow = list.find((p) => p.seriesName === "价格");
        const volRow = list.find((p) => p.seriesName === "成交量");
        const px = priceRow && priceRow.data != null ? Number(priceRow.data).toFixed(2) : "--";
        const vol = volRow && volRow.data != null
          ? (typeof volRow.data === "object" ? volRow.data.value : volRow.data)
          : null;
        return `${time}<br/>价格 ${px}${vol == null ? "" : `<br/>成交量 ${vol}`}`;
      },
    },
    xAxis: [
      {
        type: "category",
        data: categories,
        boundaryGap: false,
        axisLabel: {
          color: colors.mute,
          fontSize: 10,
          interval: 0,
          formatter: (_val, idx) => INTRADAY_AXIS_LABELS[idx] || "",
        },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: colors.line } },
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
    ],
    yAxis: [
      {
        scale: true,
        min: yMin,
        max: yMax,
        axisLabel: {
          color: colors.mute,
          fontSize: 10,
          formatter: formatAxisPrice,
        },
        splitLine: { lineStyle: { color: colors.line } },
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
    ],
    series: [
      {
        name: "价格",
        type: "line",
        data: price,
        showSymbol: false,
        lineStyle: { color: colors.series, width: 1.6 },
        itemStyle: { color: colors.series },
        markLine: {
          symbol: "none",
          silent: true,
          data: markLineData,
        },
        markPoint: showNow
          ? {
              symbol: "circle",
              symbolSize: 9,
              itemStyle: { color: colors.up },
              label: { show: false },
              data: [{ coord: [categories[index], nowPrice] }],
            }
          : {
              symbol: "circle",
              symbolSize: 12,
              data: marks,
            },
      },
      {
        name: "成交量",
        type: "bar",
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: volumeUpTo(bars, index, prevCloseCents, colors.up, colors.down),
        barMaxWidth: 10,
      },
    ],
  };
}
