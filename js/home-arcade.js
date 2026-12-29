/** Homepage arcade (C2 r6): decorative hero, guest-only CTA bounce, CTA wiring. */
import { MINI_COST } from "../shared/miniGames.js";
import { coinAmountHtml, unitIconsHtml } from "./unit-icons.js";
import { getAuthState, selectAuthChromeMode, showToast } from "./auth.js";
import { guestPlayEnabled, guestPlayEnabledSync } from "./guest-play.js";
import { homeGuestState, GUEST_GO } from "./guest-play-pure.js";
import { refreshDailyChallengeFlag, isDailyChallengeEnabled, fetchDailyChallengeStatus } from "./daily-challenge.js";
import { dailyHomeEntryHidden } from "./daily-challenge-pure.js";
import { pvpEnabled } from "./pvp/transport.js";
import { stakeEnabled, stakeEnabledSync } from "./coin-stake.js";
import { homePrimaryCta } from "./resume-meta.js";

const PANEL = {
  total: "3,586,742.63",
  float: "+1,046,318.54",
  day: "+266,027.91",
  dayPct: "+8.01%",
  mv: "3,214,906.18",
  avail: "371,836.45",
  draw: "352,617.08",
};

let stopBounceTimer = 0;
let countdownTimer = 0;
let inited = false;

function $(id) {
  return document.getElementById(id);
}

function goBtn() {
  return $("homeArcadeGo");
}

/** Split shell (layout + hit targets). */
function goSplit() {
  return $("homeArcadeGoSplit") || goBtn();
}

/** Painted face that bounces — hit targets stay static. */
function goVisual() {
  return $("homeArcadeGoVisual") || goSplit();
}

function setAuthDataset(mode) {
  const root = document.documentElement;
  if (mode === "guest" || mode === "user" || mode === "pending") {
    root.dataset.auth = mode;
  }
}

/**
 * Guest-only bounce: wait for rest phase (48–100% of cycle) before removing class.
 * pending/user: no bounce (avoids flash while auth settles).
 */
export function setHomeCtaBounce(on) {
  const b = goVisual();
  if (!b) return;
  clearTimeout(stopBounceTimer);
  if (on) {
    b.classList.add("ha-bounce");
    setAuthDataset("guest");
    delete document.documentElement.dataset.authPending;
    return;
  }
  const finish = () => {
    b.removeEventListener("animationiteration", finish);
    clearTimeout(stopBounceTimer);
    if (document.documentElement.dataset.authPending === "user") {
      b.classList.remove("ha-bounce");
      setAuthDataset("user");
      delete document.documentElement.dataset.authPending;
    }
  };
  const anim = b.getAnimations
    ? b.getAnimations().find((a) => a.animationName === "ha-cta-bounce")
    : null;
  if (anim && anim.playState === "running") {
    const t = (anim.currentTime - 800) % 1400;
    document.documentElement.dataset.authPending = "user";
    if (t < 0 || t >= 0.48 * 1400) finish();
    else {
      b.addEventListener("animationiteration", finish);
      stopBounceTimer = setTimeout(finish, 0.48 * 1400 - t + 20);
    }
  } else {
    b.classList.remove("ha-bounce");
    setAuthDataset("user");
  }
}

function applyAuthChrome() {
  const mode = selectAuthChromeMode(getAuthState());
  if (mode === "guest") {
    setHomeCtaBounce(true);
  } else if (mode === "user") {
    setHomeCtaBounce(false);
  } else {
    // pending: no bounce, mark pending so CSS does not animate
    const b = goVisual();
    if (b) b.classList.remove("ha-bounce");
    setAuthDataset("pending");
  }
}

function paintPanel() {
  const map = {
    total: PANEL.total,
    float: PANEL.float,
    day: PANEL.day,
    dayPct: PANEL.dayPct,
    mv: PANEL.mv,
    avail: PANEL.avail,
    draw: PANEL.draw,
  };
  document.querySelectorAll("#homeArcadePanel [data-num]").forEach((el) => {
    const v = map[el.dataset.num];
    if (v == null) return;
    el.textContent = v;
    if (el.dataset.num === "float" || el.dataset.num === "day" || el.dataset.num === "dayPct") {
      el.classList.toggle("is-up", v.startsWith("+"));
      el.classList.toggle("is-down", v.startsWith("–") || v.startsWith("-") || v.startsWith("\u2212"));
    }
  });
}

/**
 * Keep every panel number on one line (e.g. 「+266,027.91 +8.01%」) at any width / font scale.
 * Android WebView follows the system font size, so CSS alone can still overflow a column:
 * measure each value cell and shrink the whole panel's numerals uniformly (--fit) until all fit.
 */
let fitObserver = null;
function fitPanel() {
  const panel = $("homeArcadePanel");
  if (!panel) return;
  const cells = panel.querySelectorAll(".vw");
  panel.style.setProperty("--fit", "1");
  let fit = 1;
  cells.forEach((vw) => {
    const avail = vw.clientWidth;
    const need = vw.scrollWidth;
    if (avail > 0 && need > avail + 0.5) fit = Math.min(fit, (avail / need) * 0.97);
  });
  if (fit < 1) panel.style.setProperty("--fit", String(Math.max(0.55, Math.round(fit * 1000) / 1000)));
}

function watchPanelFit() {
  const panel = $("homeArcadePanel");
  if (!panel) return;
  fitPanel();
  if (typeof ResizeObserver === "function" && !fitObserver) {
    // Fires when the hero first gets a size (home shown) and on any resize; --fit never changes panel size.
    fitObserver = new ResizeObserver(() => fitPanel());
    fitObserver.observe(panel);
  }
  try {
    // font-display: swap → the system fallback is wider than APNum; refit once the webfont lands.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitPanel, () => {});
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", fitPanel);
  } catch {
    /* fonts API unavailable */
  }
}

function drawKline() {
  const el = $("homeArcadeKl");
  if (!el) return;
  const r2 = (v) => Math.round(v * 100) / 100;
  const lim = (p) => r2(p * 1.1);
  let s = 97;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const bars = [];
  let p = 8.36;
  for (let i = 0; i < 10; i++) {
    const o = r2(p * (1 + (rnd() - 0.5) * 0.012));
    const drift = i < 3 ? -0.016 : 0.03;
    const c = r2(o * (1 + drift + (rnd() - 0.5) * 0.03));
    bars.push({
      o,
      c,
      h: r2(Math.max(o, c) * (1 + rnd() * 0.014)),
      l: r2(Math.min(o, c) * (1 - rnd() * 0.014)),
      t: "n",
    });
    p = c;
  }
  {
    const o = r2(p * 1.018);
    const c = r2(p * 1.068);
    bars.push({ o, c, h: r2(c * 1.01), l: r2(o * 0.992), t: "n" });
    p = c;
  }
  {
    const L = lim(p);
    const o = r2(p * 1.024);
    bars.push({ o, c: L, h: L, l: r2(o * 0.99), t: "zt" });
    p = L;
  }
  {
    const L = lim(p);
    bars.push({ o: L, c: L, h: L, l: L, t: "yz" });
    p = L;
  }
  {
    const L = lim(p);
    bars.push({ o: L, c: L, h: L, l: L, t: "yz" });
    p = L;
  }
  {
    const L = lim(p);
    bars.push({ o: L, c: L, h: L, l: r2(L * 0.937), t: "tz" });
  }

  const W = el.clientWidth || 600;
  const H = el.clientHeight || 300;
  const n = bars.length;
  const padT = 26;
  const padB = 6;
  const mn = Math.min(...bars.map((b) => b.l));
  const mx = Math.max(...bars.map((b) => b.h));
  const lg = Math.log;
  const y = (v) => padT + (1 - (lg(v) - lg(mn)) / (lg(mx) - lg(mn))) * (H - padT - padB);
  const st = W / n;
  const bw = Math.max(3, Math.min(12, st * 0.6));
  let g = "";
  bars.forEach((b, i) => {
    const x = i * st + st / 2;
    const up = b.c >= b.o;
    const cls = up ? "up" : "dn";
    const X = x.toFixed(1);
    if (b.t === "yz") {
      g += `<line class="board c" style="--i:${i}" x1="${(x - bw * 0.65).toFixed(1)}" x2="${(x + bw * 0.65).toFixed(1)}" y1="${y(b.c).toFixed(1)}" y2="${y(b.c).toFixed(1)}"/>`;
    } else if (b.t === "tz") {
      g += `<line class="up wick c" style="--i:${i}" x1="${X}" x2="${X}" y1="${y(b.c).toFixed(1)}" y2="${y(b.l).toFixed(1)}"/>`;
      g += `<line class="board c" style="--i:${i}" x1="${(x - bw * 0.65).toFixed(1)}" x2="${(x + bw * 0.65).toFixed(1)}" y1="${y(b.c).toFixed(1)}" y2="${y(b.c).toFixed(1)}"/>`;
    } else {
      g += `<line class="${cls} wick c" style="--i:${i}" x1="${X}" x2="${X}" y1="${y(b.h).toFixed(1)}" y2="${y(b.l).toFixed(1)}"/>`;
      const t = y(Math.max(b.o, b.c));
      const bt = y(Math.min(b.o, b.c));
      g += `<rect class="${cls} c" style="--i:${i}" x="${(x - bw / 2).toFixed(1)}" y="${t.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1.5, bt - t).toFixed(1)}" rx="1"/>`;
    }
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${g}</svg>`;
}

function tickCountdown() {
  const el = document.querySelector("#homeArcadeDaily .ha-cd");
  if (!el) return;
  const now = Date.now();
  const sh = new Date(now + 8 * 3600e3);
  const left =
    86400 - ((sh.getUTCHours() * 3600 + sh.getUTCMinutes() * 60 + sh.getUTCSeconds()) % 86400);
  el.textContent = [Math.floor(left / 3600), Math.floor((left % 3600) / 60), left % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
  const clock = document.querySelector("#homeLanes [data-spot=daily]");
  if (clock) clock.title = "每日挑战 · 刷新 " + el.textContent;
}

async function refreshDailyPill() {
  const pill = $("homeArcadeDaily");
  if (!pill) return;
  try {
    await refreshDailyChallengeFlag();
  } catch {
    /* ignore */
  }
  const on = typeof isDailyChallengeEnabled === "function" && isDailyChallengeEnabled();
  if (!on) {
    pill.classList.remove("is-on");
    pill.hidden = true;
    return;
  }
  let status = null;
  try {
    status = await fetchDailyChallengeStatus();
  } catch {
    status = null;
  }
  const hide = !!(status && dailyHomeEntryHidden(status));
  pill.classList.toggle("is-on", !hide);
  pill.hidden = hide;
}

async function refreshHomePvp() {
  const ticket = $("homeArcadePvp");
  if (!ticket) return;
  let on = false;
  try {
    on = await pvpEnabled();
  } catch {
    on = false;
  }
  ticket.hidden = !on;
}

/** Sync 开一局 label with the in-progress game (mode / fill / day), not a default stake line. */
export function syncHomeGoLabel() {
  const b = goBtn();
  if (!b) return;
  const banner = $("resumeGameBanner");
  const resume = !!(banner && !banner.hidden);
  const title = b.querySelector("[data-ha-go-title]");
  const sub = b.querySelector("[data-ha-go-sub]");
  // 游客先玩: a visitor who is not a registered user sees the guest promise instead of a price.
  const auth = getAuthState();
  const guestMode = resume ? null : homeGuestState({ enabled: guestPlayEnabledSync(), status: auth.status, guest: auth.guest });
  const metaEl = $("resumeGameBannerMeta");
  const copy = homePrimaryCta({
    resume,
    meta: resume && metaEl ? metaEl.textContent : "",
    guest: guestMode ? GUEST_GO[guestMode] : null,
    stake: stakeEnabledSync() === true,
  });
  if (title) title.textContent = copy.title;
  if (sub) {
    if (sub.dataset.classicHtml == null) sub.dataset.classicHtml = sub.innerHTML;
    if (copy.html) {
      sub.hidden = false;
      sub.innerHTML = sub.dataset.classicHtml;
    } else {
      sub.hidden = !copy.sub;
      const shortStake = !resume && !guestMode && stakeEnabledSync() === true;
      sub.innerHTML = unitIconsHtml(shortStake ? "日 K · 自选 10–500 韭币" : copy.sub || "", { size: 12 });
    }
  }
  b.setAttribute("aria-label", copy.sub ? `${copy.title}，${copy.sub}` : copy.title);
  b.dataset.resume = resume ? "1" : "0";
  b.dataset.guest = guestMode || "";
}

/**
 * 开一局 → 韭币局 when live, else classic practice (fill-mode modal).
 * Only when an in-progress game is surfaced (resume banner → label 继续对局)
 * do we resume that exact cloud game (classic / daily / …).
 * Never route to L3 playModes / 今日挑战 from this button.
 */
function onGoClick() {
  const b = goBtn();
  const banner = $("resumeGameBanner");
  const resume = !!(b && b.dataset.resume === "1" && banner && !banner.hidden);
  if (resume) {
    const cont = $("resumeGameContinueBtn");
    if (cont) {
      cont.click();
      return;
    }
  }
  // 游客先玩: a visitor who is not registered goes straight to the classic game (a guest can only play that one);
  // the start flow itself decides between "play as guest" and "register to continue".
  if (b && b.dataset.guest && typeof window.startGame === "function") {
    window.startGame();
    return;
  }
  // 韭币局 is the featured mode: when it is live, 开一局 opens its stake picker (the start modal can switch
  // to 传统模式 in one tap). Config unreadable / feature off → the classic flow, exactly as before.
  stakeEnabled()
    .then((on) => {
      if (on && typeof window.startStakeGame === "function") return window.startStakeGame();
      if (typeof window.startClassicPractice === "function") return window.startClassicPractice();
      if (typeof window.startGame === "function") return window.startGame();
    })
    .catch(() => {
      if (typeof window.startGame === "function") window.startGame();
    });
}

function wireClicks() {
  const go = goBtn();
  if (go) go.addEventListener("click", onGoClick);
  const modes = $("homeArcadeModes");
  if (modes) {
    modes.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof window.showPlayModes === "function") window.showPlayModes();
    });
  }
  const pvp = $("homeArcadePvp");
  if (pvp) {
    pvp.addEventListener("click", () => {
      if (typeof window.showPvpLobby === "function") window.showPvpLobby();
    });
  }
  const mini = $("miniEntries");
  if (mini) {
    for (const btn of mini.querySelectorAll("[data-mini]")) {
      const kind = btn.dataset.mini;
      btn.querySelector(".mini-fee").innerHTML = coinAmountHtml(MINI_COST[kind]) + " / 局";
      btn.onclick = async () => {
        try {
          const { openMiniGame } = await import("./mini-games.js");
          if (mini.getClientRects().length) {
            mini.dispatchEvent(new Event("desk-launch"));
            await openMiniGame(kind);
          }
        } catch { showToast("小游戏暂时打不开，请刷新后重试"); }
      };
    }
    fetch("/api/v1/config").then(r => r.json()).then(json => {
      mini.hidden = !json?.data?.features?.miniGames;
    }).catch(() => {});
  }
  const learn = $("homeArcadeLearn");
  if (learn) {
    learn.addEventListener("click", () => {
      if (typeof window.showAcademy === "function") window.showAcademy();
    });
  }
  const hind = $("homeArcadeHindsight");
  if (hind) {
    hind.addEventListener("click", () => {
      if (typeof window.showHindsight === "function") window.showHindsight();
    });
  }
  const dailyBtn = document.querySelector("#homeArcadeDaily button");
  if (dailyBtn) {
    dailyBtn.addEventListener("click", () => {
      if (typeof window.onDailyChallengeCardClick === "function") window.onDailyChallengeCardClick();
      else if (typeof window.showPlayModes === "function") window.showPlayModes();
    });
  }
}

export function initHomeArcade() {
  if (inited) return;
  inited = true;
  stakeEnabled().then(() => syncHomeGoLabel()).catch(() => {}); // warm the 韭币局 flag so 开一局 routes without a round trip
  guestPlayEnabled().then(() => syncHomeGoLabel()).catch(() => {}); // same for 游客先玩: decides the button copy
  const lanes = $("homeLanes");
  if (!lanes || !lanes.classList.contains("home-arcade")) return;

  paintPanel();
  watchPanelFit();
  drawKline();
  let resizeT = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(drawKline, 80);
  });

  wireClicks();
  // Retain the normal homepage if the room asset or lazy chunk is unavailable.
  import("./desk-home.js")
    .then(({ initDesk }) => initDesk(lanes, PANEL))
    .catch((err) => console.warn("工位未加载，保留普通首页", err));
  applyAuthChrome();
  document.addEventListener("stockgame:auth-changed", applyAuthChrome);
  document.addEventListener("stockgame:auth-changed", syncHomeGoLabel);

  syncHomeGoLabel();
  const banner = $("resumeGameBanner");
  if (banner && typeof MutationObserver !== "undefined") {
    new MutationObserver(() => syncHomeGoLabel()).observe(banner, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
  }
  document.addEventListener("stockgame:resume-changed", syncHomeGoLabel);

  tickCountdown();
  countdownTimer = window.setInterval(tickCountdown, 1000);

  void refreshDailyPill();
  void refreshHomePvp();
  document.addEventListener("stockgame:auth-changed", () => {
    void refreshHomePvp();
    void refreshDailyPill();
  });
  document.addEventListener("stockgame:daily-finished", () => {
    void refreshDailyPill();
  });
  // Another tab can finish today's challenge while this homepage stays open.
  // Re-read only when the page is shown again. No timer.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshDailyPillIfHome();
  });
  window.addEventListener("pageshow", () => {
    refreshDailyPillIfHome();
  });
}

/** Homepage shell is on screen (not a game / result / other route). */
function homepageShowing() {
  const lanes = $("homeLanes");
  if (!lanes || lanes.hidden) return false;
  const start = document.getElementById("startScreen");
  if (!start || start.style.display === "none") return false;
  return true;
}

function refreshDailyPillIfHome() {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  if (!homepageShowing()) return;
  void refreshDailyPill();
}

export function refreshHomeArcadeChrome() {
  void refreshDailyPill();
  void refreshHomePvp();
  syncHomeGoLabel();
  applyAuthChrome();
}
