/** Compact SVG 分时 for 「股神的一天」. Server supplies the deterministic tape. */

const UP = "#C84B31";
const DOWN = "#2E7D4F";
const SELL = "#2A6F97";

function mins(time) {
  const [h, m] = String(time || "09:25")
    .split(":")
    .map(Number);
  return h * 60 + m;
}

function sessionX(time, left, width) {
  const t = mins(time);
  const open = 9 * 60 + 25;
  const lunch = 11 * 60 + 30;
  const afternoon = 13 * 60;
  const close = 15 * 60;
  const morning = lunch - open;
  const rest = close - afternoon;
  const total = morning + rest;
  let u;
  if (t <= lunch) u = Math.max(0, t - open) / total;
  else if (t < afternoon) u = morning / total;
  else u = (morning + Math.min(close, t) - afternoon) / total;
  return left + u * width;
}

function yuan(fen) {
  return (fen / 100).toFixed(2);
}

function pct(fen, prev) {
  const v = (fen / prev - 1) * 100;
  return (v > 0 ? "+" : "") + v.toFixed(2) + "%";
}

function splitByPrev(points, prev) {
  const segs = [];
  let cur = [];
  let side = null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const nextSide = p.fen >= prev ? "up" : "down";
    if (side && nextSide !== side && cur.length) {
      const a = points[i - 1];
      const span = p.fen - a.fen || 1;
      const u = (prev - a.fen) / span;
      const cross = {
        t: p.t,
        fen: prev,
        xHint: u,
        from: a,
        to: p,
      };
      cur.push(cross);
      segs.push({ side, pts: cur });
      cur = [cross, p];
    } else {
      cur.push(p);
    }
    side = nextSide;
  }
  if (cur.length) segs.push({ side: side || "up", pts: cur });
  return segs;
}

function xy(p, box, prev, lo, hi) {
  const x =
    p.from && p.to
      ? sessionX(p.from.t, box.l, box.w) +
        (sessionX(p.to.t, box.l, box.w) - sessionX(p.from.t, box.l, box.w)) * p.xHint
      : sessionX(p.t, box.l, box.w);
  const y = box.t + ((hi - p.fen) / (hi - lo || 1)) * box.h;
  return [x, y];
}

export function tapeChartHtml(tape, { tall = false } = {}) {
  if (!tape?.points?.length) return "";
  const prev = tape.prevClose || 1000;
  const w = 340;
  const h = tall ? 124 : 64;
  const box = { l: 8, t: tall ? 22 : 16, w: 324, h: tall ? 78 : 38 };
  const fens = tape.points.map((p) => p.fen).concat(prev);
  const pad = Math.max(8, Math.round((Math.max(...fens) - Math.min(...fens)) * 0.12) || 8);
  const lo = Math.min(...fens) - pad;
  const hi = Math.max(...fens) + pad;
  const yPrev = box.t + ((hi - prev) / (hi - lo || 1)) * box.h;
  const segs = splitByPrev(tape.points, prev);
  const paths = segs
    .map((seg) => {
      const coords = seg.pts.map((p) => xy(p, box, prev, lo, hi));
      const line = coords.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
      const fill =
        `M${coords[0][0].toFixed(1)} ${yPrev.toFixed(1)} ` +
        coords.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(" ") +
        ` L${coords.at(-1)[0].toFixed(1)} ${yPrev.toFixed(1)} Z`;
      const color = seg.side === "down" ? DOWN : UP;
      return `<path d="${fill}" fill="${color}" opacity=".14"/><path d="${line}" fill="none" stroke="${color}" stroke-width="${tall ? 1.8 : 1.5}" stroke-linejoin="round" stroke-linecap="round"/>`;
    })
    .join("");
  const last = tape.points.at(-1);
  const [lx, ly] = xy(last, box, prev, lo, hi);
  const liveColor = last.fen >= prev ? UP : DOWN;
  const marks = (tape.marks || [])
    .map((m) => {
      const [x, y] = xy({ t: m.t, fen: m.fen }, box, prev, lo, hi);
      const buy = m.side === "buy";
      const color = buy ? UP : SELL;
      const label = buy ? "买" : "卖";
      const nearPrice = x > box.l + box.w * 0.62 && y < box.t + 14;
      const ty = nearPrice ? Math.min(h - 4, y + 12) : Math.max(box.t - 2, y - 7);
      return `<g class="mg-tape-mark ${buy ? "is-buy" : "is-sell"}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.1" fill="${color}"/><text x="${x.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" fill="${color}">${label}</text></g>`;
    })
    .join("");
  const axis = tall
    ? `<text x="8" y="${h - 4}" class="mg-tape-axis">09:25</text><text x="168" y="${h - 4}" text-anchor="middle" class="mg-tape-axis">11:30/13:00</text><text x="332" y="${h - 4}" text-anchor="end" class="mg-tape-axis">15:00</text>`
    : "";
  const stats = tall
    ? `<div class="mg-tape-stats"><span>高 ${pct(tape.highFen, prev)}</span><span>低 ${pct(tape.lowFen, prev)}</span><span>收 ${pct(tape.closeFen, prev)}</span></div>`
    : "";
  return (
    `<div class="mg-tape${tall ? " is-tall" : ""}">` +
    `<div class="mg-tape-live"><b>${yuan(tape.lastFen)}</b><em class="${last.fen >= prev ? "rise" : "fall"}">${pct(tape.lastFen, prev)}</em></div>` +
    `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="分时走势">` +
    `<path d="M${box.l} ${yPrev.toFixed(1)} H${box.l + box.w}" stroke="#b7a48a" stroke-dasharray="3 3" stroke-width="1"/>` +
    `<text x="${box.l + box.w}" y="${Math.max(9, yPrev - 3).toFixed(1)}" text-anchor="end" class="mg-tape-prev">昨收</text>` +
    paths +
    marks +
    `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3.2" fill="${liveColor}" stroke="#fff8ea" stroke-width="1.2"/>` +
    axis +
    `</svg>` +
    stats +
    `</div>`
  );
}

export function tapeReviewHtml(tape) {
  if (!tape?.points?.length) return "";
  return `<section class="mg-tape-card"><h2>今日分时与买卖点</h2>${tapeChartHtml(tape, { tall: true })}</section>`;
}
