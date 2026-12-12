/**
 * Intraday indicators from minute close + volume only.
 * Every function is causal: output[i] depends only on inputs[0..i].
 * KDJ is omitted — it needs high and low, which these bars do not store.
 */

/** Volume-weighted average of minute closes. Not turnover VWAP. */
export function vwapApprox(closes, volumes) {
  const out = [];
  let pv = 0;
  let volSum = 0;
  for (let i = 0; i < closes.length; i += 1) {
    const vol = Number(volumes[i]) || 0;
    const px = Number(closes[i]);
    if (vol > 0 && Number.isFinite(px)) {
      pv += px * vol;
      volSum += vol;
    }
    out.push(volSum > 0 ? pv / volSum : (Number.isFinite(px) ? px : null));
  }
  return out;
}

/** Population-stdev Bollinger bands. Null until `period` closes exist. */
export function bollinger(closes, period = 20, k = 2) {
  const mid = [];
  const upper = [];
  const lower = [];
  for (let i = 0; i < closes.length; i += 1) {
    if (i < period - 1) {
      mid.push(null);
      upper.push(null);
      lower.push(null);
      continue;
    }
    let sum = 0;
    for (let j = i - period + 1; j <= i; j += 1) sum += closes[j];
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const d = closes[j] - mean;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / period);
    mid.push(mean);
    upper.push(mean + k * sd);
    lower.push(mean - k * sd);
  }
  return { mid, upper, lower, period, k };
}

function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const alpha = 2 / (period + 1);
  let sum = 0;
  let prev = null;
  let seen = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) {
      prev = null;
      sum = 0;
      seen = 0;
      continue;
    }
    seen += 1;
    if (prev == null) {
      sum += v;
      if (seen === period) {
        prev = sum / period;
        out[i] = prev;
      }
    } else {
      prev = v * alpha + prev * (1 - alpha);
      out[i] = prev;
    }
  }
  return out;
}

/** MACD 12/26/9 on closes. Histogram is DIF − DEA (not doubled). */
export function macd(closes, short = 12, long = 26, signal = 9) {
  const emaShort = ema(closes, short);
  const emaLong = ema(closes, long);
  const dif = closes.map((_, i) => (
    emaShort[i] == null || emaLong[i] == null ? null : emaShort[i] - emaLong[i]
  ));
  const dea = ema(dif, signal);
  const hist = dif.map((v, i) => (v == null || dea[i] == null ? null : v - dea[i]));
  return { dif, dea, hist, short, long, signal };
}

/** Wilder RSI. Null until `period` changes exist (index `period`). */
export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const ch = closes[i] - closes[i - 1];
    if (ch >= 0) gain += ch;
    else loss -= ch;
  }
  let avgG = gain / period;
  let avgL = loss / period;
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = period + 1; i < closes.length; i += 1) {
    const ch = closes[i] - closes[i - 1];
    const g = ch > 0 ? ch : 0;
    const l = ch < 0 ? -ch : 0;
    avgG = (avgG * (period - 1) + g) / period;
    avgL = (avgL * (period - 1) + l) / period;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

export const INTRADAY_INDICATORS = Object.freeze({
  "": "关闭",
  avg: "分时均价",
  macd: "MACD",
  rsi: "RSI",
  boll: "BOLL",
});

export const INTRADAY_INDICATOR_NOTES = Object.freeze({
  avg: "按分钟收盘和成交量加权，不是成交额均价。只画已经走完的分钟。",
  macd: "MACD（12, 26, 9）用分钟收盘。只画已经走完的分钟。",
  rsi: "RSI（14）用分钟收盘。只画已经走完的分钟。",
  boll: "BOLL（20, 2）用分钟收盘。只画已经走完的分钟。",
});
