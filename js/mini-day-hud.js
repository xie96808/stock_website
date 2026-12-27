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

function moodFace(mood) {
  if (mood >= 65) return "calm";
  if (mood >= 35) return "tense";
  return "crash";
}

function catSvg(kind, face) {
  if (kind === "job") {
    return `<svg class="mg-cat-svg" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M7 14.5 5.2 6.8c2.4.4 4.2 1.8 5.4 3.6M25 14.5l1.8-7.7c-2.4.4-4.2 1.8-5.4 3.6" fill="#f4efe4" stroke="#3a2e25" stroke-width="1.5" stroke-linejoin="round"/>
      <ellipse cx="16" cy="18.2" rx="9.2" ry="8.1" fill="#f7f1e4" stroke="#3a2e25" stroke-width="1.6"/>
      <circle cx="12.2" cy="17.4" r="2.5" fill="none" stroke="#3a2e25" stroke-width="1.3"/>
      <circle cx="19.8" cy="17.4" r="2.5" fill="none" stroke="#3a2e25" stroke-width="1.3"/>
      <path d="M14.7 17.4h2.6" stroke="#3a2e25" stroke-width="1.2"/>
      <circle cx="12.2" cy="17.5" r=".7" fill="#3a2e25"/>
      <circle cx="19.8" cy="17.5" r=".7" fill="#3a2e25"/>
      <path d="M14.6 21.6c.8.7 2 .7 2.8 0" fill="none" stroke="#3a2e25" stroke-width="1.2" stroke-linecap="round"/>
    </svg>`;
  }
  if (face === "calm") {
    return `<svg class="mg-cat-svg" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M7.2 14.2 5.4 6.6c2.5.5 4.3 1.9 5.4 3.7M24.8 14.2l1.8-7.6c-2.5.5-4.3 1.9-5.4 3.7" fill="#f6efe3" stroke="#3a2e25" stroke-width="1.5" stroke-linejoin="round"/>
      <ellipse cx="16" cy="18" rx="9.1" ry="8" fill="#f8f2e6" stroke="#3a2e25" stroke-width="1.6"/>
      <path d="M10.6 17.2c1.1-1.3 2.6-1.3 3.6 0M17.8 17.2c1.1-1.3 2.6-1.3 3.6 0" fill="none" stroke="#3a2e25" stroke-width="1.4" stroke-linecap="round"/>
      <path d="M14.4 21.2c1 .9 2.3.9 3.3 0" fill="none" stroke="#3a2e25" stroke-width="1.3" stroke-linecap="round"/>
    </svg>`;
  }
  if (face === "tense") {
    return `<svg class="mg-cat-svg" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M7.2 14.2 5.4 6.6c2.5.5 4.3 1.9 5.4 3.7M24.8 14.2l1.8-7.6c-2.5.5-4.3 1.9-5.4 3.7" fill="#f6efe3" stroke="#3a2e25" stroke-width="1.5" stroke-linejoin="round"/>
      <ellipse cx="16" cy="18" rx="9.1" ry="8" fill="#f8f2e6" stroke="#3a2e25" stroke-width="1.6"/>
      <circle cx="12.3" cy="17.3" r="1.7" fill="#3a2e25"/>
      <circle cx="19.7" cy="17.3" r="1.7" fill="#3a2e25"/>
      <path d="M23.8 12.4c.2 1.5-.4 2.6-1.3 3.2" fill="none" stroke="#5b8fb5" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M13.8 22.1h4.4" stroke="#3a2e25" stroke-width="1.3" stroke-linecap="round"/>
    </svg>`;
  }
  return `<svg class="mg-cat-svg" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M6.4 13.6 3.8 5.8c2.8.2 4.8 1.8 6 3.8M25.6 13.6l2.6-7.8c-2.8.2-4.8 1.8-6 3.8M8.2 10.2 6.6 7.4M23.8 10.2l1.6-2.8" fill="#f6efe3" stroke="#3a2e25" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
    <ellipse cx="16" cy="18.2" rx="9.2" ry="8.1" fill="#f8f2e6" stroke="#3a2e25" stroke-width="1.6"/>
    <circle cx="12.2" cy="17.4" r="2.1" fill="none" stroke="#3a2e25" stroke-width="1.2"/>
    <circle cx="19.8" cy="17.4" r="2.1" fill="none" stroke="#3a2e25" stroke-width="1.2"/>
    <path d="M12.2 15.6v3.6M10.4 17.4h3.6M19.8 15.6v3.6M18 17.4h3.6" stroke="#3a2e25" stroke-width="1"/>
    <path d="M13.6 22.4c1.4-1.2 3.4-1.2 4.8 0" fill="none" stroke="#3a2e25" stroke-width="1.3" stroke-linecap="round"/>
  </svg>`;
}

function meterRow(label, value, kind) {
  const n = clampPct(value);
  const face = kind === "mood" ? moodFace(n) : "work";
  const toneClass = kind === "mood" ? ` is-${face}` : " is-work";
  return (
    `<div class="mg-meter-row${toneClass}">` +
    `<small>${label}</small>` +
    `<div class="mg-meter-shell" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}" data-value="${n}">` +
    `<span class="mg-meter-track"><i style="width:${n}%"></i></span>` +
    `<span class="mg-meter-cat" style="left:calc(11px + (100% - 22px) * ${n} / 100)">${catSvg(kind, face)}</span>` +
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
    `<div class="mg-hud-meters">${meterRow("心态", mood, "mood")}${meterRow("工作进度", job, "job")}</div>` +
    "</div>"
  );
}
