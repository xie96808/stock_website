import { sceneBar, walletHtml, crop } from "./office-scenes.js";
/**
 * 连续登录奖励 client: home entry and seven-day flip calendar.
 * Server flag: loginStreakEnabled (GET /me/streak → { enabled:false } hides everything).
 */
import { api, getAuthState, selectIsAuthenticated } from "./auth.js";
import { openCtlOverlay, closeCtlOverlay, showStampToast } from "./controls.js";
import { coinIconHtml, announceCoinGain } from "./jiu-coin.js";
import { streakGain } from "./coin-gain-pure.js";
import { chipModels, noteText, pillModel, shouldAutoOpen } from "./login-streak-pure.js";

const SEEN_KEY = "stockgame.streak.autoshown";
let state = null;
let busy = false;
let wired = false;

function readSeen() {
  try {
    return localStorage.getItem(SEEN_KEY) || "";
  } catch {
    return "";
  }
}
function writeSeen(ymd) {
  try {
    localStorage.setItem(SEEN_KEY, ymd);
  } catch {
    /* private mode */
  }
}
const authed = () => selectIsAuthenticated(getAuthState());
const $ = (id) => document.getElementById(id);

function ensureModal() {
  if ($("streakModal")) return;
  const t = document.createElement("template");
  t.innerHTML = `<div class="announcements-modal os-overlay" id="streakModal" hidden aria-hidden="true">
    <section class="os-scene os-calendar" role="dialog" aria-modal="true" aria-labelledby="streakTitle">
      ${sceneBar("每日签到", "streakTitle", "streakCloseX")}
      <div class="os-page"><h3 id="streakSub"></h3><div id="streakDays"></div></div>
      <button class="os-red" id="streakClaim"></button>
      <div id="streakNote"></div>
    </section></div>`;
  document.body.appendChild(t.content.firstElementChild);
}

function paintModal() {
  if (!state?.enabled) return;
  $("streakModal").querySelector(".os-wallet").innerHTML = walletHtml(state.balance);
  $("streakSub").title = `最长连续 ${state.bestRun || 0} 天`;
  $("streakSub").innerHTML = state.runDays ? `连续签到 <b>${state.runDays}</b> 天` : "今天，打个卡";
  $("streakNote").textContent = noteText(state) || "7 天一轮，签满再来";
  $("streakDays").innerHTML = chipModels(state)
    .map((c) => {
      const last = c.day === 7;
      const gift = last ? crop("streak", 87, 1186, 205, 198, "os-gift") : "";
      const wheel = last && c.spins ? crop("streak", 600, 1173, 173, 205, "os-spin") : "";
      const stamp = c.status === "done" ? crop("streak", 137, 749, 119, 114, "os-stamp") : "";
      return `<div class="os-date ${c.status}" data-day="${c.day}" aria-label="第${c.day}天，${c.status === "done" ? "已领取" : c.status === "today" ? "今日" : "待解锁"}，${c.coins}韭币">
    ${gift}<div>第${c.day}天</div>${stamp}
    <strong>${coinIconHtml({ size: 18 })} +${c.coins}</strong>
    ${c.spins ? `<small>转盘次数 +${c.spins}</small>` : ""}${wheel}</div>`;
    })
    .join("");
  const btn = $("streakClaim");
  btn.disabled = busy || state.claimedToday;
  btn.innerHTML = busy
    ? "领取中…"
    : state.claimedToday
      ? "今天已领取"
      : `签到领取 ${state.next?.coins ?? ""} ${coinIconHtml({ size: 22 })}`;
}

function paintPill() {
  const pill = $("homeStreak");
  if (!pill) return;
  const m = authed() && state ? pillModel(state) : null;
  pill.hidden = !m;
  pill.classList.toggle("is-on", !!m);
  if (!m) return;
  pill.classList.toggle("is-claimable", m.claimable);
  pill.querySelector(".hs-txt").textContent = m.text;
  pill.querySelector("button").textContent = m.button;
}

let inflight = null;
let fetchedAt = 0;

/** `stockgame:auth-changed` fires on every chrome repaint: reuse a state fetched in the last 15s. */
export async function refreshStreak({ force = false } = {}) {
  if (!authed()) {
    state = null;
    paintPill();
    return null;
  }
  if (!force && state && Date.now() - fetchedAt < 15000) return state;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const { data } = await api("/me/streak");
      state = data && data.enabled ? data : null;
    } catch {
      state = null;
    }
    fetchedAt = Date.now();
    paintPill();
    if ($("streakModal") && !$("streakModal").hidden) paintModal();
    return state;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export function closeStreakModal() {
  const m = $("streakModal");
  if (m) closeCtlOverlay(m);
}

export async function openStreakModal() {
  await refreshStreak();
  if (!state) return;
  ensureModal();
  wire();
  paintModal();
  openCtlOverlay($("streakModal"));
}

async function claim() {
  if (busy || !state || state.claimedToday) return;
  busy = true;
  paintModal();
  try {
    const { data } = await api("/me/streak/claim", { method: "POST", body: {} });
    state = data.state;
    fetchedAt = Date.now();
    paintModal();
    const stamp = $("streakDays").querySelector(`[data-day="${state.day}"] .os-stamp`);
    if (stamp?.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await stamp
        .animate(
          [
            { opacity: 0, transform: "scale(2.1) rotate(-16deg)" },
            { opacity: 1, transform: "scale(.92)" },
            { transform: "scale(1)" },
          ],
          { duration: 320 },
        )
        .finished.catch(() => {});
    }
    announceCoinGain(streakGain(data.claimed)).catch(() => {}); // 「获得韭币」卡片（带当前余额）；转盘次数写在卡片说明里
  } catch (e) {
    if (e && e.status === 409) {
      await refreshStreak({ force: true }); // another tab already claimed today
    } else if (e && e.status === 404) {
      state = null;
      closeStreakModal();
    } else {
      showStampToast("领取失败，请稍后再试", "error");
    }
  } finally {
    busy = false;
    paintPill();
    paintModal();
  }
}

function wire() {
  const modal = $("streakModal");
  if (!modal || modal.dataset.wired) return;
  modal.dataset.wired = "1";
  $("streakCloseX").addEventListener("click", closeStreakModal);
  $("streakClaim").addEventListener("click", claim);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeStreakModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) closeStreakModal();
  });
}

/** Wait until the announcement popup (if open) is gone, then run fn. */
function afterAnnouncements(fn) {
  const a = $("announcementsModal");
  if (!a || a.hidden) return fn();
  const obs = new MutationObserver(() => {
    if (a.hidden) {
      obs.disconnect();
      window.setTimeout(fn, 250);
    }
  });
  obs.observe(a, { attributes: true, attributeFilter: ["hidden"] });
}

function homeVisible() {
  const s = $("startScreen");
  return !!(s && s.offsetParent !== null && !/^#\/pvp\/./.test(location.hash));
}

async function maybeAutoOpen() {
  const s = await refreshStreak();
  if (!s || !shouldAutoOpen(s, readSeen())) return;
  afterAnnouncements(() => {
    if (!state || state.claimedToday || !homeVisible()) return;
    writeSeen(state.today);
    openStreakModal().catch(() => {});
  });
}

export function initLoginStreak() {
  const pill = $("homeStreak");
  if (pill && !pill.dataset.wired) {
    pill.dataset.wired = "1";
    pill.querySelector("button").addEventListener("click", () => {
      openStreakModal().catch(() => {});
    });
  }
  if (!wired) {
    wired = true;
    document.addEventListener("stockgame:auth-changed", (e) => {
      if (
        e.detail &&
        e.detail.ready &&
        selectIsAuthenticated({ status: e.detail.status, user: e.detail.user, ready: e.detail.ready })
      )
        maybeAutoOpen();
      else {
        state = null;
        fetchedAt = 0;
        paintPill();
      }
    });
  }
  if (authed()) maybeAutoOpen();
}
