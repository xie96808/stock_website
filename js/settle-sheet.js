import { PVP_FILL_MODE } from "../shared/pvpMetrics.js";
import { INTRADAY_BAR_COUNT, intradayBestRoundTrip } from "../shared/intraday.js";
import { duelBalance } from "./trade-focus.js";
import { buildRegretModel } from "./regret-pure.js";
import { coinAmountHtml } from "./unit-icons.js";

// Compare the incremental result to one feasible round trip, not to the stock's move.
export function minuteProfile(bars, prev, trades, alpha, allowDebt = false) {
  const extra = intradayBestRoundTrip(bars, prev, allowDebt).extra;
  const capture =
    extra > 0 && Number.isFinite(alpha) ? Math.max(0, Math.round((alpha * 2 * prev * 100) / extra)) : null;
  let name = "稳健操盘手",
    line = "多看一眼，少追一笔";
  if (!trades.length) {
    name = "底仓守门员";
    line = "今天没动，底仓替你上班";
  } else if (alpha < -0.00005) {
    name = "反向做 T 选手";
    line = "忙了一圈，还不如拿着";
  } else if (capture >= 80) {
    name = "分时狙击手";
    line = "这波差价，吃得够准";
  } else if (trades.length >= 8) {
    name = "盘口快手";
    line = "今天最忙的是交易键";
  } else if (trades[0].index >= INTRADAY_BAR_COUNT - 30) {
    name = "尾盘选手";
    line = "收盘铃快响了才出手";
  } else if (alpha > 0.00005) {
    name = "差价捕手";
    line = "比一直拿着多赚了一截";
  }
  return { capture, name, line };
}

export function duelProfile(view, key) {
  const bars = view.market?.bars || [];
  const seat = view[key];
  if (view.mode === "intraday") {
    if (!Array.isArray(seat?.trades)) return "";
    const prev = view.market?.prevCloseCents;
    const hold = prev ? (bars.at(-1)?.[0] - prev) / (2 * prev) : NaN;
    return minuteProfile(bars, prev, seat.trades, seat.alpha ?? seat.returnPpm / 1e6 - hold, true).name;
  }
  const actions = view.resolvedActions?.map((row) => row[key]);
  if (!actions?.length || actions.some((a) => !a)) return "";
  return buildRegretModel({ bars, actions, fillMode: PVP_FILL_MODE })?.persona.name || "";
}

const el = (id) => document.getElementById(id);
function jump(root, selectors) {
  for (const selector of selectors) {
    const node = root.querySelector(selector);
    if (node?.getClientRects().length) {
      node.scrollIntoView({ block: "start" });
      return;
    }
  }
}
function shareMinute() {
  const text = [
    "分时结算",
    el("intradayRevealName").textContent,
    el("intradayRevealDate").textContent,
    "做 T 收益 " + el("intradayTReturn").textContent,
  ].join(" · ");
  if (navigator.share)
    return navigator.share({ text }).catch((e) => {
      if (e.name !== "AbortError") window.prompt("复制战绩", text);
    });
  window.prompt("复制战绩", text);
}

function mount(root, title, stock, again, share, targets) {
  let head = root.querySelector(".ss-head");
  if (!head) {
    head = document.createElement("div");
    head.className = "ss-head";
    head.innerHTML =
      '<button type="button" aria-label="返回" class="ss-back">←</button><div><strong></strong><small></small></div><button type="button" aria-label="分享战绩" class="ss-share"><svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 11L16 6M7 13L16 18"/><circle cx="5" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/></svg></button>';
    root.prepend(head);
    const footer = document.createElement("div");
    footer.className = "ss-foot";
    footer.innerHTML =
      '<button type="button" class="ctl ctl-secondary">查看复盘</button><button type="button" class="ctl ctl-primary"></button>';
    root.append(footer);
  }
  const footer = root.querySelector(".ss-foot");
  head.querySelector("strong").textContent = title;
  head.querySelector("small").textContent = stock;
  head.querySelector(".ss-back").onclick = () =>
    root.closest("section[id]")?.querySelector(".sg-backbar:not([hidden]) .sg-back")?.click();
  head.querySelector(".ss-share").onclick = share;
  footer.firstElementChild.onclick = () => jump(root, targets);
  footer.lastElementChild.textContent = title.endsWith("对战") ? "再战一局" : "再来一局";
  footer.lastElementChild.hidden = !again || again.hidden;
  footer.lastElementChild.onclick = () => again?.click();
  root.classList.add("ss-sheet");
}

function stripe(value, duel = false) {
  const track = document.createElement("div");
  track.className = "rg-bar is-static" + (duel ? " ss-dual" : "");
  track.setAttribute("aria-hidden", "true");
  track.style.setProperty("--rg-w", Math.min(100, Math.max(0, value)) + "%");
  track.innerHTML = '<div class="rg-bar__fill"></div>';
  return track;
}

function note(root) {
  let box = root.querySelector(".ss-note");
  if (!box) {
    box = document.createElement("div");
    box.className = "ss-note";
    root.append(box);
  }
  box.replaceChildren();
  return box;
}
function label(parent, tag, value) {
  const child = document.createElement(tag);
  child.textContent = value;
  parent.append(child);
  return child;
}

export function soloSheet(kind, profile) {
  const minute = kind === "minute";
  const root = el(minute ? "intradaySettle" : "resultScreen");
  if (!root) return;
  if (!minute && (!["stake", "classic"].includes(kind) || !profile)) {
    root.classList.remove("ss-sheet");
    return;
  }
  mount(
    root,
    minute ? "分时结算" : "日 K 结算",
    el(minute ? "intradayRevealName" : "stockReveal").textContent,
    minute ? el("intradayAgain") : root.querySelector(".result-actions .result-act--primary"),
    minute ? shareMinute : () => el("resultShareImageBtn").click(),
    minute
      ? ["#intradayReview", ".intraday-result-hero .grade-title", ".market-stage"]
      : ["#reviewEntry", "#bsReport", "#klineAnalysis", "#resultRegret"],
  );
  const box = note(root);
  if (!profile) return;
  if (profile.capture != null) {
    const title = minute ? "单次最优差价达成 " : "最优收益达成 ";
    label(
      box,
      "div",
      profile.capture > 100
        ? "已超越单次最优差价 " + (profile.capture - 100) + "%"
        : title + profile.capture + "%",
    );
    box.append(stripe(profile.capture));
  }
  label(box, "small", "你的炒股性格");
  label(box, "strong", profile.name);
  label(box, "p", profile.line);
}

export function duelSheet(view) {
  const screen = el("pvpResultScreen"),
    root = screen?.querySelector(".pvp-wrap");
  if (!root) return;
  const minute = view?.mode === "intraday";
  const percent = (seat) => (Number.isFinite(seat?.returnPpm) ? seat.returnPpm / 10000 : null);
  const state = duelBalance(percent(view?.me), percent(view?.opponent));
  if (!state || view.status !== "settled" || view.terminal?.type !== "completed") {
    root.classList.remove("ss-sheet");
    return;
  }
  mount(
    root,
    minute ? "分时对战" : "日 K 对战",
    view.identity?.stockName ? [view.identity.stockName, view.identity.stockCode].filter(Boolean).join(" ") : "",
    el("pvpResultAgain"),
    () => el("pvpResultShareFriend").click(),
    minute
      ? ['[data-review="box"]', ".pvp-id-extra .pvp-explain:last-child"]
      : ["#pvpResultAnalysis", "#pvpResultHoldBox"],
  );
  for (const [id, key] of [
    ["Me", "me"],
    ["Opp", "opponent"],
  ]) {
    const card = el("pvpResult" + id + "Card");
    const tag = card.querySelector(".ss-persona") || label(card, "strong", "");
    tag.className = "ss-persona";
    tag.textContent = duelProfile(view, key);
  }
  const box = note(root);
  if (minute && view.identity?.tradeDate) el("pvpResultPeriod").textContent = view.identity.tradeDate;
  if (!minute && !root.querySelector(".ss-legend")) {
    const legend = label(root, "div", "");
    legend.className = "ss-legend";
    legend.innerHTML = "<span>我方 <b>买</b> <i>卖</i></span><span>对手 <b>△ 买</b> <i>▽ 卖</i></span>";
  }
  box.append(stripe(state.split, true));
  label(box, "div", state.label);
  const coins = view.me.coinDelta;
  if (Number.isFinite(coins))
    label(box, "b", "").innerHTML = coinAmountHtml((coins > 0 ? "+" : "") + coins, { size: 16 });
  const won = view.me.outcome === "win";
  const lineByTrade = minute && won && view.me.trades?.length && view.me.alpha > 0 ? "这几笔差价没白忙" : "";
  const line = !state.gap
    ? el("pvpResultHeadline").textContent
    : Math.abs(state.gap) < 0.5
      ? won
        ? "差一点就被追上了"
        : "就差一点，下局再来"
      : lineByTrade || (won ? (state.gap > 5 ? "这趟车，你坐得更稳" : "这局多挣了一截") : "这回让对面先拿一分");
  label(box, "p", line);
}

// Show the played days first. The zoom grip still exposes the complete history.
export function focusPlayedDays(node, option, historyLength, count) {
  if (
    !node.closest?.(".ss-sheet") ||
    !window.matchMedia("(max-width:760px) and (orientation:portrait)").matches ||
    count < 2 ||
    !(count > historyLength)
  )
    return;
  for (const zoom of option.dataZoom || []) {
    zoom.start = (Math.max(0, historyLength - 3) * 100) / (count - 1);
    zoom.end = 100;
  }
}
