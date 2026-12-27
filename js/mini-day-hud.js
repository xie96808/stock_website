/** Frontend-only HUD markup for 「股神的一天」 stamps and stat cells. */
import { CAPITAL } from "../shared/miniGames.js";
import { escapeHtml } from "./unit-icons.js";

const money = (n) => Math.round(n).toLocaleString("zh-CN");
const clampPct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const CAT_SRC = "assets/mini-games/hud/cat-head.png";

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

function meterCell(label, value, kind) {
  const n = clampPct(value);
  return (
    `<div class="mg-hud-cell mg-hud-meter is-${kind}">` +
    `<small>${label}</small>` +
    `<div class="mg-meter-shell" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}" data-value="${n}">` +
    `<span class="mg-meter-track"><i style="width:${n}%"></i></span>` +
    `<img class="mg-meter-cat" src="${CAT_SRC}" alt="" style="--n:${n}">` +
    `</div></div>`
  );
}

export function dayHudHtml(d, prev = null, { ending = false } = {}) {
  const wealth = Math.round(Number(d.wealth) || 0);
  const pnl = wealth - CAPITAL;
  const mood = clampPct(d.mood);
  const job = clampPct(d.job);
  const wealthLabel = ending ? "模拟盈亏" : "模拟资产";
  const wealthMain = ending
    ? `<b class="mg-num ${tone(pnl)}">${arrow(pnl) ? `<i class="mg-arrow" aria-hidden="true">${arrow(pnl)}</i> ` : ""}${signedMoney(pnl)}</b>`
    : `<b class="mg-num">${money(wealth)}</b>${deltaLine(pnl)}`;
  return (
    '<div class="mg-stats mg-hud">' +
    `<div class="mg-hud-cell mg-hud-wealth"><small>${wealthLabel}</small>${wealthMain}</div>` +
    meterCell("心态", mood, "mood") +
    meterCell("工作进度", job, "job") +
    "</div>"
  );
}
