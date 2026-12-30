import { setPvpAvatar } from "./bot-art.js";
import { showToast, getAuthState } from "../auth.js";
import { parseRouteHash } from "../screen-router.js";
import { openCtlOverlay, closeCtlOverlay, setCtlState } from "../controls.js";
import { holdPvpSocket, pvpEnabled, pvpFetch, pvpSocketHealthy, whenAuthReady } from "./transport.js";
import { loadChunk } from "../chunk-reload.js";
import { coinIconHtml, refreshJiuCoinStatus } from "../jiu-coin.js";
import { escapeHtml } from "../unit-icons.js";
import { giftArtNode } from "./gift-art.js";

const GIFT_MS = 1700;
const GIFT_EMOJI = { flower: "🌸", tomato: "🍅", pipe: "💨", coffee: "☕", fish: "🐟", leaf: "🥬" };
const GIFT_NAME = { flower: "花花", tomato: "番茄", pipe: "烟斗", coffee: "咖啡", fish: "臭鱼", leaf: "菜叶" };
const IGNORE_KEY = "pvp-ignored-invites";
const JOIN_KEY = "pvp-join-code";

let started = false;
let enabled = null;
let stopPoll = null;
let releaseSocket = null;
let afterGift = 0;
let inbound = [];
let timeBase = { server: 0, local: 0 };
let showingId = "";
let busy = false;
let pulledMatch = "";
let pulling = false;
const seenGifts = new Set();

function loadIgnored() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(IGNORE_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch {
    return new Set();
  }
}

const ignored = loadIgnored();

function saveIgnored() {
  try { sessionStorage.setItem(IGNORE_KEY, JSON.stringify([...ignored].slice(-40))); } catch { /* ignore */ }
}

function dialog() {
  return document.getElementById("pvpInviteDialog");
}

function hideInvite() {
  const node = dialog();
  if (node && !node.hidden) closeCtlOverlay(node, { restoreFocus: !pulling });
  showingId = "";
}

function giftStage() {
  let node = document.getElementById("pvpGiftStage");
  if (node) return node;
  node = document.createElement("div");
  node.id = "pvpGiftStage";
  node.className = "pvp-gift-stage";
  node.setAttribute("aria-live", "polite");
  document.body.append(node);
  return node;
}

export function showGift(event) {
  if (!event || seenGifts.has(event.id)) return;
  seenGifts.add(event.id);
  const stage = giftStage();
  const node = document.createElement("div");
  const kind = GIFT_EMOJI[event.kind] ? event.kind : "flower";
  node.className = `pvp-gift pvp-gift-${kind}`;
  const emoji = GIFT_EMOJI[kind];
  const art = document.createElement("p");
  art.className = "pvp-gift-emoji";
  const drawn = giftArtNode(kind, { size: 96, className: "pvp-gift-fly-img" });
  if (drawn) art.append(drawn);
  else art.textContent = emoji;
  const caption = document.createElement("p");
  caption.className = "pvp-gift-caption";
  const who = event.nickname || "对手";
  if (event.credit > 0) {
    caption.innerHTML = `${escapeHtml(who)} 送来${GIFT_NAME[kind]}　<span class="jiu-coin-amt">${coinIconHtml({ size: 14 })}<span class="jiu-price-num">+${event.credit}</span></span>`;
    refreshJiuCoinStatus().catch(() => {});
  } else {
    caption.textContent = `${who} 送来${GIFT_NAME[kind]}`;
  }
  node.append(art, caption);
  stage.append(node);
  window.setTimeout(() => node.remove(), GIFT_MS);
}

// The global invitation can be accepted over a sheet, not just the lobby.
// Dismiss the underlying UI only after the server has accepted the challenge.
async function enterInvitedRoom(id) {
  if (pulling) return;
  pulling = true;
  try {
    const [lobby, room] = await Promise.all([
      loadChunk(() => import("./lobby.js")),
      loadChunk(() => import("./room.js")),
    ]);
    lobby.leavePvpLobby();
    hideInvite();
    const tutorialSkip = document.getElementById("sgTutSkip");
    if (tutorialSkip?.getClientRects().length) tutorialSkip.click();
    document.querySelector(".cg-overlay.is-open #cgOk")?.click();
    if (document.getElementById("fillModeModal")?.hidden === false) window.cancelFillModeModal?.();
    if (document.getElementById("gameScreen")?.classList.contains("active")) {
      const game = await import("../game.js");
      game.leaveGameScreen();
    }
    for (const el of document.querySelectorAll('.is-open:not([hidden])')) {
      if (el === dialog() || !el.matches('[aria-modal="true"], .ctl-overlay, .auth-modal, .announcements-modal, .feedback-modal, .jiu-coin-modal, .pvp-dialog, .pvp-rank-help-modal')) continue;
      const close = el.querySelector('.auth-close, .announcements-close-x, .feedback-close-x, .lw-close, .pvp-rank-help-close, .jiu-coin-close-x, #leekShopCloseX, #dailyChallengeConfirmCloseX');
      if (close) close.click();
      else await closeCtlOverlay(el, { ms: 0, restoreFocus: false });
    }
    await room.showPvpRoom(id);
    pulledMatch = id;
  } finally {
    pulling = false;
  }
}

async function maybeEnterReady(data) {
  const id = data?.activeMatchId || "";
  const status = data?.activeMatchStatus || "";
  if (!id) {
    pulledMatch = "";
    return;
  }
  if (status !== "waiting_ready") return;
  const hash = parseRouteHash() || "";
  if (hash === `pvp/${id}`) {
    pulledMatch = id;
    return;
  }
  if (pulledMatch === id || pulling || busy) return;
  await enterInvitedRoom(id);
}

function nowServer() {
  if (!timeBase.server) return Date.now();
  return timeBase.server + (Date.now() - timeBase.local);
}

function nextInvite() {
  const now = nowServer();
  return (inbound || []).find((card) => card?.challengeId && !ignored.has(String(card.challengeId)) && (!card.expiresAt || card.expiresAt > now)) || null;
}

function showInvite(card) {
  const node = dialog();
  if (!node || !card) return;
  if (showingId === card.challengeId && !node.hidden && !node.classList.contains("is-leaving")) return;
  showingId = card.challengeId;
  setCtlState(document.getElementById("pvpInviteAccept"), "default", { clearDisabled: true, syncImg: false });
  const img = document.getElementById("pvpInviteAvatar");
  if (img) setPvpAvatar(img, card, { size: 64 });
  const copy = document.getElementById("pvpInviteCopy");
  if (copy) copy.textContent = `${card.nickname || "对手"} 邀请你对战`;
  const note = document.getElementById("pvpInviteNote");
  if (note) note.textContent = "";
  if (node.hidden || node.classList.contains("is-leaving")) openCtlOverlay(node, { focusSelector: "#pvpInviteAccept" });
}

function refreshInvite() {
  if (busy || pulling) return;
  const card = nextInvite();
  if (!card) {
    hideInvite();
    return;
  }
  showInvite(card);
}

async function battleOn() {
  if (enabled === true) return true;
  enabled = await pvpEnabled();
  return enabled === true;
}

async function poll() {
  const auth = getAuthState();
  if (!auth.ready || !auth.user || document.visibilityState === "hidden") return;
  if (!(await battleOn())) return;
  try {
    const { data } = await pvpFetch("/me/pvp/state");
    inbound = data?.inbound || [];
    if (data?.serverNow) timeBase = { server: data.serverNow, local: Date.now() };
    refreshInvite();
    await maybeEnterReady(data);
  } catch { /* the next tick retries */ }
  if (wantsReactions()) await receiveGifts();
}

async function receiveGifts() {
  const userId = getAuthState().user?.id;
  if (!userId) return;
  try {
    const { data } = await pvpFetch(`/pvp/reactions?after=${afterGift}`);
    if (getAuthState().user?.id !== userId) return;
    for (const event of data?.events || []) {
      if (event.id > afterGift) afterGift = event.id;
      showGift(event);
    }
  } catch { /* gifts are optional */ }
}

async function respond(accept) {
  const id = showingId;
  if (!id || busy) return;
  busy = true;
  const note = document.getElementById("pvpInviteNote");
  const busyBtn = document.getElementById(accept ? "pvpInviteAccept" : "pvpInviteDecline");
  const buttons = dialog().querySelectorAll("button");
  for (const button of buttons) button.disabled = true;
  setCtlState(busyBtn, "loading", { syncImg: false });
  try {
    const { data } = await pvpFetch(`/pvp/challenges/${encodeURIComponent(id)}/respond`, {
      method: "POST",
      body: { accept },
    });
    if (accept && !data?.matchId) throw new Error("未获取到对战房间，请重试");
    ignored.add(String(id));
    saveIgnored();
    if (accept) {
      await enterInvitedRoom(data.matchId);
      return;
    }
    hideInvite();
    document.dispatchEvent(new Event("pvp:refresh-lobby"));
    await poll();
  } catch (err) {
    if (accept && ignored.has(String(id))) {
      hideInvite();
      showToast("已接受约战，正在重新进入房间", "error");
      window.setTimeout(() => poll().catch(() => {}), 300);
    } else if (note) note.textContent = err.message || "没能处理这条约战";
  } finally {
    busy = false;
    setCtlState(busyBtn, "default", { clearDisabled: true, syncImg: false });
    for (const button of buttons) button.disabled = false;
    if (!accept && ignored.has(String(id))) refreshInvite();
  }
}

function wire() {
  const node = dialog();
  if (!node || node.dataset.wired) return;
  node.dataset.wired = "1";
  // Keep the invitation out of transformed or inert screen containers.
  document.body.append(node);
  document.getElementById("pvpInviteIgnore")?.addEventListener("click", () => {
    if (showingId) {
      ignored.add(String(showingId));
      saveIgnored();
    }
    refreshInvite();
  });
  document.getElementById("pvpInviteDecline")?.addEventListener("click", () => { respond(false).catch(() => {}); });
  document.getElementById("pvpInviteAccept")?.addEventListener("click", () => { respond(true).catch(() => {}); });
}

function onMatchOrResultScreen() {
  const hash = String(parseRouteHash() || "");
  return /^pvp\//.test(hash) && !hash.startsWith("pvp/join/");
}

function wantsReactions() {
  return onMatchOrResultScreen();
}

/** Invite popup and incoming gifts, on every page while logged in. */
export function startPvpNotices() {
  if (started || typeof document === "undefined") return;
  started = true;
  wire();
  let debounceTimer = 0;
  const beat = () => poll().catch(() => {});
  const debouncedBeat = () => {
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(beat, 500);
  };
  document.addEventListener("stockgame:auth-changed", () => {
    enabled = null;
    if (!getAuthState().user) {
      inbound = [];
      hideInvite();
    } else {
      let code = "";
      try { code = sessionStorage.getItem(JOIN_KEY) || ""; } catch { code = ""; }
      if (code) {
        loadChunk(() => import("./lobby.js")).then((mod) => mod.joinSharedBattle(code)).catch(() => {});
      }
    }
    beat();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") beat();
  });
  whenAuthReady().then(() => {
    beat();
    // WS is the invalidation signal; poll slowly as a safety net (was 1.5s).
    const basePoll = () => (pvpSocketHealthy() ? 12_000 : 4_000);
    let timer = 0;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try { await beat(); } catch { /* ignore */ }
      if (stopped) return;
      timer = window.setTimeout(tick, basePoll() * (0.8 + Math.random() * 0.4));
    };
    timer = window.setTimeout(tick, basePoll());
    stopPoll = () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(debounceTimer);
    };
    releaseSocket = holdPvpSocket((msg) => {
      if (msg?.t === "gift.received") return receiveGifts();
      if (msg?.t === "challenge.changed" || msg?.t === "lobby.changed" || msg?.t === "match.changed") {
        debouncedBeat();
      }
    });
  }).catch(() => {});
}

export function stopPvpNotices() {
  if (stopPoll) stopPoll();
  stopPoll = null;
  if (releaseSocket) releaseSocket();
  releaseSocket = null;
  started = false;
}
