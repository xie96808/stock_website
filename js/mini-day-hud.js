/** Frontend-only HUD markup for 「股神的一天」 stamps and stat cells. */
import { CAPITAL } from "../shared/miniGames.js";
import { escapeHtml } from "./unit-icons.js";

const money = (n) => Math.round(n).toLocaleString("zh-CN");
const clampPct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

export function stampHtml(caption) {
  const raw = String(caption || "").trim();
  const compact = raw.replace(/\s+/g, "");
  const glyphs = [];
  for (const ch of compact) {
    if (/\d/.test(ch) && glyphs.length && /^\d+$/.test(glyphs.at(-1))) glyphs[glyphs.length - 1] += ch;
    else glyphs.push(ch);
  }
  return (
    `<b class="mg-stamp" aria-label="${escapeHtml(raw)}">` +
    glyphs.map((g) => `<span>${escapeHtml(g)}</span>`).join("") +
    "</b>"
  );
}

function tone(delta) {
  if (delta > 0) return "rise";
  if (delta < 0) return "fall";
  return "";
}

function arrow(delta) {
  if (delta > 0) return "▲";
  if (delta < 0) return "▼";
  return "";
}

function signedMoney(n) {
  const v = Math.round(n);
  return (v > 0 ? "+" : "") + money(v);
}

function deltaLine(delta) {
  if (!delta) return "";
  return `<em class="mg-delta ${tone(delta)}">${arrow(delta)} ${signedMoney(delta)}</em>`;
}

function tick(delta) {
  if (!delta) return "";
  return ` <i class="mg-arrow ${tone(delta)}" aria-hidden="true">${arrow(delta)}</i>`;
}

function meter(pct, kind) {
  const n = clampPct(pct);
  if (kind === "bar") {
    return `<span class="mg-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}"><i style="width:${n}%"></i></span>`;
  }
  return `<span class="mg-meter" aria-hidden="true"><i style="width:${n}%"></i></span>`;
}

export function dayHudHtml(d, prev = null, { ending = false } = {}) {
  const wealth = Math.round(Number(d.wealth) || 0);
  const pnl = wealth - CAPITAL;
  const mood = clampPct(d.mood);
  const job = clampPct(d.job);
  const moodDelta = prev ? mood - clampPct(prev.mood) : 0;
  const jobDelta = prev ? job - clampPct(prev.job) : 0;
  const wealthLabel = ending ? "模拟盈亏" : "模拟资产";
  const wealthMain = ending
    ? `<b class="mg-num ${tone(pnl)}">${arrow(pnl) ? `<i class="mg-arrow" aria-hidden="true">${arrow(pnl)}</i> ` : ""}${signedMoney(pnl)}</b>`
    : `<b class="mg-num">${money(wealth)}</b>${deltaLine(pnl)}`;
  return (
    '<div class="mg-stats mg-hud">' +
    `<div class="mg-hud-cell"><small>${wealthLabel}</small>${wealthMain}</div>` +
    `<div class="mg-hud-cell"><small>心态</small><b class="mg-num">${mood}${tick(moodDelta)}</b>${meter(mood, "meter")}</div>` +
    `<div class="mg-hud-cell"><small>工作进度</small><b class="mg-num">${job}%${tick(jobDelta)}</b>${meter(job, "bar")}</div>` +
    "</div>"
  );
}
