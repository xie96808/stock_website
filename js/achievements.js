import { awardPage, sceneBar, trophy, walletHtml } from "./office-scenes.js";
import { unitIconsHtml } from "./unit-icons.js";
/**
 * 成就 client: collectible trophies with progress and server-backed claims.
 * Server flag: achievementsEnabled (GET /me/achievements → { enabled:false } hides everything).
 */
import { api, getAuthState, selectIsAuthenticated } from "./auth.js";
import { openCtlOverlay, closeCtlOverlay, showStampToast } from "./controls.js";
import { refreshJiuCoinStatus, announceCoinGain } from "./jiu-coin.js";
import { achievementGain, achievementUnlocks } from "./coin-gain-pure.js";
import {
  sections,
  progressPct,
  progressLabel,
  rewardLabel,
  pillModel,
  claimAllLabel,
  unlockName,
} from "./achievements-pure.js";

let state = null;
let inflight = null;
let fetchedAt = 0;
let busy = false;
let wired = false;
let filter = "all",
  page = 0,
  selected = null;
const $ = (id) => document.getElementById(id);
const authed = () => selectIsAuthenticated(getAuthState());
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

export function achievementsState() {
  return state;
}

function ensureModal() {
  if ($("achModal")) return;
  const t = document.createElement("template");
  t.innerHTML = `<div class="announcements-modal os-overlay" id="achModal" hidden aria-hidden="true">
    <section class="os-scene os-cabinet" role="dialog" aria-modal="true" aria-labelledby="achTitle">
      ${sceneBar("我的成就", "achTitle", "achCloseX")}
      <div id="achSub"></div><div id="achList"></div>
      <button class="os-red" id="achClaimAll"></button>
    </section></div>`;
  document.body.appendChild(t.content.firstElementChild);
}

function detail(it) {
  return `<section class="os-detail" aria-label="成就详情">
    <button data-dismiss aria-label="返回展柜">×</button>
    ${trophy(it)}<h3>${esc(it.name)}</h3><p>${esc(it.desc)}</p>
    <progress max="100" value="${progressPct(it)}"></progress>
    <div>${esc(progressLabel(it))}</div><p>${unitIconsHtml(rewardLabel(it))}</p>
    ${
      it.claimable
        ? `<button class="os-red" data-ach-claim="${esc(it.key)}" ${busy ? "disabled" : ""}>领取奖励</button>`
        : `<b>${it.claimed ? "已领取" : "未解锁"}</b>`
    }</section>`;
}

function paintModal() {
  if (!state?.enabled) return;
  const { claimed, total, claimable, earnedCoins } = state.summary;
  $("achModal").querySelector(".os-wallet").innerHTML = walletHtml(state.balance);
  $("achSub").innerHTML = `<strong>已收集 <b>${claimed}</b> / ${total}</strong>
    <progress value="${claimed}" max="${total || 1}"></progress>`;
  const groups = [{ id: "all", name: "全部" }, ...sections(state)];
  const data = awardPage(state, filter, page);
  page = data.index;
  const tabs = groups
    .map(
      (g) =>
        `<button data-ach-group="${esc(g.id)}" aria-pressed="${g.id === filter}">${esc(g.name)}${g.claimable ? "<i></i>" : ""}</button>`,
    )
    .join("");
  const shelf = data.items
    .map(
      (
        it,
      ) => `<button data-key="${esc(it.key)}" class="os-prize ${it.claimable ? "ready" : it.claimed ? "owned" : "locked"}" aria-label="${esc(it.name)}，${it.claimable ? "可领取" : it.claimed ? "已领取" : "未解锁"}">
    ${trophy(it)}<span>${esc(it.name)}</span></button>`,
    )
    .join("");
  const chosen = state.items.find((it) => it.key === selected);
  $("achList").innerHTML = `<div class="os-groups">${tabs}</div>
    <div class="os-shelves">${shelf}</div>
    <div class="os-pager"><button data-page="-1" aria-label="上一页" ${page ? "" : "disabled"}>‹</button>
      <span>${page + 1} / ${data.count}</span><button data-page="1" aria-label="下一页" ${page + 1 < data.count ? "" : "disabled"}>›</button>
    </div>${chosen ? detail(chosen) : ""}`;
  const btn = $("achClaimAll");
  btn.disabled = !claimable || busy;
  btn.innerHTML = busy
    ? "领取中…"
    : claimable
      ? unitIconsHtml(claimAllLabel(state).replace("全部领取", "一键领取"))
      : "暂无可领取";
  btn.title = "累计领取 " + earnedCoins + " 韭币";
}
function paintPill() {
  const pill = $("homeAch");
  if (!pill) return;
  const m = authed() && state ? pillModel(state) : null;
  pill.hidden = !m;
  pill.classList.toggle("is-on", !!m);
  if (!m) return;
  pill.classList.toggle("is-claimable", m.claimable);
  pill.querySelector(".ha-pill-txt").textContent = m.text;
}

/** GET /me/achievements; `stockgame:auth-changed` fires on every chrome repaint, so reuse a fetch from the last 15s. */
export async function refreshAchievements({ force = false } = {}) {
  if (!authed()) {
    state = null;
    paintPill();
    return null;
  }
  if (!force && state && Date.now() - fetchedAt < 15000) return state;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const { data } = await api("/me/achievements");
      state = data && data.enabled ? data : null;
    } catch {
      state = null;
    }
    fetchedAt = Date.now();
    paintPill();
    if ($("achModal") && !$("achModal").hidden) paintModal();
    return state;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export function closeAchievementsModal() {
  const m = $("achModal");
  if (m) closeCtlOverlay(m);
}

export async function openAchievementsModal() {
  await refreshAchievements({ force: true });
  if (!state) return;
  selected = null;
  filter = "all";
  page = 0;
  ensureModal();
  wire();
  paintModal();
  openCtlOverlay($("achModal"));
}

async function doClaim(key) {
  if (busy || !state) return;
  busy = true;
  paintModal();
  try {
    const path = key ? `/me/achievements/${encodeURIComponent(key)}/claim` : "/me/achievements/claim-all";
    const { data } = await api(path, { method: "POST", body: {} });
    state = data.state;
    fetchedAt = Date.now();
    // 「获得韭币」卡片（一次点击领的算一笔）；领到的解锁项（头像框等）仍用提示条说一声
    const gain = achievementGain(data);
    if (gain) announceCoinGain({ ...gain, balance: gain.balance ?? data.state?.balance }).catch(() => {});
    const unlocked = achievementUnlocks(data, unlockName);
    if (unlocked) showStampToast(unlocked, "success");
    refreshJiuCoinStatus().catch(() => {});
  } catch (e) {
    if (e && e.status === 409) await refreshAchievements({ force: true });
    else if (e && e.status === 404) {
      state = null;
      closeAchievementsModal();
    } else showStampToast("领取失败，请稍后再试", "error");
  } finally {
    busy = false;
    paintPill();
    paintModal();
  }
}

function wire() {
  const modal = $("achModal");
  if (!modal || modal.dataset.wired) return;
  modal.dataset.wired = "1";
  $("achCloseX").addEventListener("click", closeAchievementsModal);
  $("achClaimAll").addEventListener("click", () => doClaim(null));
  $("achList").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || busy || b.disabled) return;
    if (b.dataset.achClaim) return doClaim(b.dataset.achClaim);
    if (b.dataset.achGroup) {
      filter = b.dataset.achGroup;
      page = 0;
    }
    if (b.dataset.page) page += Number(b.dataset.page);
    selected = b.dataset.key || null;
    paintModal();
    const focus = selected
      ? "[data-dismiss]"
      : b.dataset.achGroup
        ? '[aria-pressed="true"]'
        : ".os-pager button:not(:disabled)";
    $("achList").querySelector(focus)?.focus({ preventScroll: true });
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeAchievementsModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || modal.hidden) return;
    if (selected) {
      selected = null;
      paintModal();
    } else closeAchievementsModal();
  });
}

export function initAchievements() {
  const pill = $("homeAch");
  if (pill && !pill.dataset.wired) {
    pill.dataset.wired = "1";
    pill.addEventListener("click", () => {
      openAchievementsModal().catch(() => {});
    });
  }
  if (!wired) {
    wired = true;
    document.addEventListener("stockgame:auth-changed", () => {
      if (authed()) refreshAchievements().catch(() => {});
      else {
        state = null;
        fetchedAt = 0;
        paintPill();
      }
    });
  }
  if (authed()) refreshAchievements().catch(() => {});
}
