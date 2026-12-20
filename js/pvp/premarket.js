import { INTRADAY_BAR_COUNT, formatReturnPct } from "../../shared/intraday.js";

const price = cents => (cents / 100).toFixed(2);
const tone = delta => delta > 0 ? "positive" : delta < 0 ? "negative" : "neutral";

// Daily rows: open, close, high, low in fen; volume in lots. The two charts
// use the same stock but have their own price scales. No calendar dates.
export function premarketMarkup(data) {
  const daily = data?.daily;
  const minutes = data?.minutes;
  if (!Array.isArray(daily) || daily.length < 5 ||
      !daily.every(row => Array.isArray(row) && row.length === 5 && row.every(Number.isFinite)) ||
      !Array.isArray(minutes) || minutes.length !== INTRADAY_BAR_COUNT || !minutes.every(Number.isFinite)) return "";
  const [,close,high,low,volume] = daily.at(-1);
  const [,prior,,,prevVol] = daily.at(-2);
  // In-progress matches may still carry the previous 20-day snapshot.
  const candlesData = daily.slice(-30);
  const step = 280 / candlesData.length;
  const width = Math.min(20, step * 0.68);
  const top = Math.max(...candlesData.map(row => row[2]));
  const bottom = Math.min(...candlesData.map(row => row[3]));
  const y = v => 10 + (top - v) / Math.max(1, top - bottom) * 105;
  const candles = candlesData.map(([o,c,h,l],i) => {
    const x = 46 + step * (i + 0.5);
    const ago = candlesData.length - i;
    const label = ago === 1 ? "昨日" : [10,20,30].includes(ago) ? `前${ago}日` : "";
    const anchor = i === 0 ? "start" : ago === 1 ? "end" : "middle";
    return `<g class="${tone(c-o)}">
      <path d="M${x} ${y(h)}V${y(l)}" stroke="currentColor" stroke-width="1.2"/>
      <rect x="${x-width/2}" y="${y(Math.max(o,c))}" width="${width}" height="${Math.max(1.3,Math.abs(y(c)-y(o)))}" fill="currentColor"/>
      <text x="${x}" y="135" text-anchor="${anchor}">${label}</text>
    </g>`;
  }).join("");
  const range = Math.max(1,...minutes.map(v=>Math.abs(v-prior)));
  const points = minutes.map((v,i)=>`${(46+i*280/(minutes.length-1)).toFixed(1)},${(62-(v-prior)*52/range).toFixed(1)}`).join(" ");
  return `<div class="pre-stats">
    <div>昨日涨跌<strong class="${tone(close-prior)}">${formatReturnPct(close / prior - 1)}</strong></div>
    <div>昨日振幅<strong>${((high-low)*100/prior).toFixed(2)}%</strong></div>
    <div>成交量较前日<strong>${prevVol > 0 ? formatReturnPct(volume / prevVol - 1) : "—"}</strong></div>
  </div>
  <div class="pre-plot"><h4>近 ${candlesData.length} 日 K 线 <small>昨收 ${price(close)}</small></h4>
    <svg viewBox="0 0 336 142" role="img" aria-label="近 ${candlesData.length} 个交易日开高低收">
      <text y="14">${price(top)}</text><text y="116">${price(bottom)}</text>
      <path d="M46 10H326M46 115H326" stroke="var(--line)" stroke-opacity=".45" stroke-dasharray="3 4"/>
      ${candles}
    </svg>
  </div>
  <div class="pre-plot"><h4>昨日分时 <small>高 ${price(high)}　低 ${price(low)}</small></h4>
    <svg viewBox="0 0 336 142" role="img" aria-label="上一交易日分时走势">
      <text y="66">${price(prior)}</text>
      <path d="M46 62H326" stroke="var(--mute)" stroke-dasharray="4 4"/>
      <polyline points="${points}" fill="none" stroke="var(--pre-line)" stroke-width="1.7" stroke-linejoin="round"/>
      <text x="46" y="136">09:31</text><text x="186" y="136" text-anchor="middle">11:30 / 13:00</text>
      <text x="326" y="136" text-anchor="end">15:00</text>
    </svg>
  </div>`;
}
