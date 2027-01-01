// Shared presentation helpers. Returns are in percentage points (not ratios or ppm).
import { coinAmountHtml } from "./unit-icons.js";

import { INTRADAY_MAX_SHARES } from "../shared/intraday.js";
const byId = (id) => document.getElementById(id);
const pct = (n) => (Number.isFinite(n) ? (n >= 0 ? "+" : "") + n.toFixed(2) + "%" : "—");
const tone = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");

export function duelBalance(mine, opponent) {
  if (!Number.isFinite(mine) || !Number.isFinite(opponent)) return null;
  // Match the two displayed values. A large gap never erases either player's colour.
  const gap = (Math.round(Number(mine.toFixed(2)) * 100) - Math.round(Number(opponent.toFixed(2)) * 100)) / 100;
  const split = 50 + 40 * Math.tanh(gap / 3.1);
  const label = !gap ? "双方持平" : (gap > 0 ? "我领先 " : "对手领先 ") + Math.abs(gap).toFixed(2) + " 个百分点";
  return { gap, split, label };
}

export function soloTradeState(shares, cash, price) {
  const full = shares >= INTRADAY_MAX_SHARES;
  const short = cash < price;
  return {
    buy: !full && !short,
    sell: shares > 0,
    hint: full ? "已满仓，暂不可买" : short ? "现金不足，暂不可买" : !shares ? "空仓，可买入" : "可买可卖",
  };
}

function text(el, value) {
  if (el && el.textContent !== value) el.textContent = value;
}

// One final character per column; animate only digits that change, never the sign or decimal.
export function rollReturn(el, value, formatted = pct(value)) {
  if (!el || el.dataset.last === formatted) return;
  const prev = el.dataset.last || "";
  el.dataset.last = formatted;
  el.dataset.tone = tone(Number.parseFloat(formatted));
  el.setAttribute("aria-label", formatted);
  if (!el.getClientRects().length || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = formatted;
    return;
  }
  const sign = Number.parseFloat(formatted) < Number.parseFloat(prev) ? -1 : 1;
  const frag = document.createDocumentFragment();
  Array.from(formatted).forEach((ch, i) => {
    const old = prev[prev.length - formatted.length + i];
    const digit = document.createElement("span");
    digit.textContent = ch;
    if (old && ch !== old && /\d/.test(ch) && /\d/.test(old)) {
      digit.dataset.was = old;
      digit.style.setProperty("--dir", String(sign));
    }
    frag.append(digit);
  });
  el.replaceChildren(frag);
}

export function quote(el, price, change) {
  if (!el) return;
  text(el.querySelector("b"), Number.isFinite(price) ? price.toFixed(2) : "—");
  text(el.querySelector("span"), pct(change));
  if (el.dataset.tone !== tone(change)) el.dataset.tone = tone(change);
}

export function soloHud(
  root,
  { name, value, stage, detail, stake, progress, empty, position, hint, price, change },
) {
  if (!root) return;
  const hud = root.querySelector(".tf-hud");
  if (!hud) return;
  text(root.querySelector(".tf-name"), name);
  rollReturn(hud.querySelector(".tf-number"), value);
  text(hud.querySelector(".tf-stage"), stage);
  text(hud.querySelector(".tf-detail"), detail);
  const amount = hud.querySelector(".tf-stake");

  if (amount.dataset.value !== String(stake)) {
    amount.dataset.value = String(stake);
    amount.innerHTML = Number.isFinite(stake)
      ? "投入 " + coinAmountHtml(stake.toLocaleString("zh-CN"), { size: 13 })
      : "";
  }
  hud.style.setProperty("--elapsed", 100 * Math.max(0, Math.min(1, progress)) + "%");
  const pos = root.querySelector(".tf-position");
  pos?.toggleAttribute("data-empty", empty);
  text(pos, position);
  text(root.querySelector(".tf-hint"), hint);
  quote(root.querySelector(".tf-price"), price, change);
}

export function duelHud(view, mine, opponent, stage, seconds, fraction) {
  const screen = byId("pvpRoomScreen");
  const track = byId("tfBalance");
  if (!screen || !track) return;
  if (track.dataset.game !== view.matchId) {
    track.dataset.game = view.matchId;
    for (const id of ["tfMe", "tfOpp"]) delete byId(id).dataset.last;
  }
  rollReturn(byId("tfMe"), mine);
  rollReturn(byId("tfOpp"), opponent);
  text(byId("tfRound"), stage);
  text(byId("tfSeconds"), Number.isFinite(seconds) ? String(seconds) : "—");
  const clock = byId("tfTimer");
  clock.style.setProperty("--time", Math.min(1, Math.max(0, fraction || 0)) * 360 + "deg");
  clock.classList.toggle("urgent", seconds != null && seconds <= 5);
  const state = duelBalance(mine, opponent);
  const label = state?.label || "同步双方收益中";
  if (track.getAttribute("aria-label") !== label) {
    track.style.setProperty("--split", (state?.split ?? 50) + "%");
    track.setAttribute("aria-label", label);
    track.title = label;
  }
}
