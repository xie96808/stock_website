/** 「继续对局」banner on the home / 模拟盘 landing: shown when the server still holds an active
 *  normal-mode session for the logged-in user (left via back / hash change / reload / app close).
 *  Source of truth is GET /games/active (server also expires stale sessions there) — nothing is
 *  cached across users. 继续 = same start path as the start dialog's 继续游戏 (no cost);
 *  放弃 = ctlConfirm (hand-drawn sheet, no browser dialog) then POST /games/:id/abandon (non-refundable). */
import { api, getAuthState, showToast, selectPlayer, selectIsGuest } from './auth.js';
import { ctlConfirm } from './controls.js';
import { loadCloudGameDraft, abandonCloudGame } from './game-sync.js';
import { isResumableActive, resumeDay, resumeMetaText } from './resume-meta.js';
import {
  loadResumeHint,
  saveResumeHint,
  hintDayInfo,
  hintToActive,
  markResumeHintStale,
  draftFallbackAllowed,
} from './resume-hint.js';

let current = null; // active DTO currently shown
let token = 0; // latest refresh wins
let busy = false;
let inited = false;
let debounce = 0;

const $ = (id) => document.getElementById(id);

/** The account that may have a resumable game: a registered user, or the guest playing their one free game. */
function userId() {
  const a = getAuthState();
  const p = a && (a.status === 'authenticated' || a.status === 'guest') ? selectPlayer(a) : null;
  return p ? p.id : null;
}

function gameScreenBusy() {
  const g = $('gameScreen');
  const r = $('resultScreen');
  const m = $('fillModeModal');
  return !!((g && g.classList.contains('active')) || (r && r.classList.contains('active')) || (m && !m.hidden));
}

export function hideResumeBanner() {
  token += 1; // invalidate any in-flight refresh
  current = null;
  const el = $('resumeGameBanner');
  if (el) el.hidden = true;
  setBusy(false);
  try {
    document.dispatchEvent(new CustomEvent('stockgame:resume-changed', { detail: { active: false } }));
  } catch { /* ignore */ }
}

function paint(active, dayInfo) {
  const el = $('resumeGameBanner');
  if (!el) return;
  current = active;
  $('resumeGameBannerMeta').textContent = resumeMetaText(active, dayInfo);
  setBusy(false);
  el.hidden = false;
  try {
    document.dispatchEvent(new CustomEvent('stockgame:resume-changed', { detail: { active: true } }));
  } catch { /* ignore */ }
}

/** Paint the banner from localStorage before the network round trip. No-op if one is already showing. */
function paintLocalResume(uid) {
  const el = $('resumeGameBanner');
  if (!uid || !el || !el.hidden || gameScreenBusy()) return false;
  const hint = loadResumeHint(uid);
  if (hint) {
    paint(hintToActive(hint), hintDayInfo(hint));
    return true;
  }
  if (!draftFallbackAllowed()) return false;
  const draft = loadCloudGameDraft({ userId: uid });
  if (!draft || !draft.gameId) return false;
  const n = Array.isArray(draft.actions) ? draft.actions.length : 0;
  // Mode is unknown until /games/active returns — don't label it 经典练习.
  paint(
    { gameId: draft.gameId, status: 'active', gameKind: 'pending', fillMode: draft.fillMode, gameDays: 30 },
    { day: Math.min(n + 1, 30), total: 30, ready: false },
  );
  return true;
}

function rememberActive(uid, active, dayInfo) {
  if (!uid || !active) return;
  saveResumeHint({
    userId: uid,
    gameId: active.gameId,
    gameKind: active.gameKind || 'classic',
    fillMode: active.fillMode,
    gameDays: active.gameDays || (dayInfo && dayInfo.total) || 30,
    protocolVersion: active.protocolVersion,
    actionsLength: dayInfo ? (dayInfo.ready ? dayInfo.total : Math.max(0, dayInfo.day - 1)) : null,
    ready: !!(dayInfo && dayInfo.ready),
  });
}

/** True when this account has something the home button can continue without waiting. */
export function hasLocalResume() {
  const uid = userId();
  if (!uid) return false;
  const el = $('resumeGameBanner');
  if (el && !el.hidden && current && current.gameId) return true;
  if (loadResumeHint(uid)) return true;
  if (draftFallbackAllowed() && loadCloudGameDraft({ userId: uid })) return true;
  return false;
}

/**
 * Continue the in-progress game from home (banner or local hint).
 * Does not start a new game and does not spend 韭币.
 */
export function resumeActiveFromHome() {
  const uid = userId();
  if (!uid || gameScreenBusy()) return false;
  if (!current || !$('resumeGameBanner') || $('resumeGameBanner').hidden) {
    if (!paintLocalResume(uid)) return false;
  }
  if (!current || !current.gameId) return false;
  void onContinue();
  return true;
}

function setBusy(on, label) {
  busy = on;
  const c = $('resumeGameContinueBtn');
  const a = $('resumeGameAbandonBtn');
  if (c) {
    c.disabled = on;
    c.querySelector('.resume-banner__label').textContent = on && label ? label : '继续对局';
  }
  if (a) a.disabled = on;
}

export async function refreshResumeBanner() {
  const el = $('resumeGameBanner');
  if (!el) return;
  const uid = userId();
  if (!uid || gameScreenBusy()) {
    if (!uid) hideResumeBanner();
    else if (gameScreenBusy()) { el.hidden = true; }
    return;
  }
  paintLocalResume(uid);
  if (busy) return;
  const my = ++token;
  try {
    const { data } = await api('/games/active');
    if (my !== token || userId() !== uid || gameScreenBusy()) return;
    if (!isResumableActive(data)) {
      markResumeHintStale();
      hideResumeBanner();
      return;
    }
    let state = null;
    if ((data.protocolVersion || '') === 'event-v1') {
      try {
        state = (await api(`/games/${encodeURIComponent(data.gameId)}/state`)).data;
      } catch { state = null; }
    }
    if (my !== token || userId() !== uid || gameScreenBusy()) return;
    const draft = loadCloudGameDraft({ gameId: data.gameId, userId: uid });
    const dayInfo = resumeDay({
      state,
      draftActions: draft && draft.actions,
      total: data.gameDays,
    });
    rememberActive(uid, data, dayInfo);
    paint(data, dayInfo);
  } catch {
    // Offline / server error: keep whatever is shown, never invent a banner.
  }
}

function scheduleRefresh() {
  window.clearTimeout(debounce);
  debounce = window.setTimeout(() => { void refreshResumeBanner(); }, 150);
}

async function onContinue() {
  if (busy || !current) return;
  const expectId = current.gameId;
  const uid = userId();
  if (!uid) { hideResumeBanner(); return; }
  setBusy(true, '恢复中…');
  try {
    // Re-check on the server right now: it may have been finished / expired / abandoned elsewhere.
    const { data } = await api('/games/active');
    if (!isResumableActive(data) || data.gameId !== expectId) {
      showToast('这局已经结束或过期了', 'error');
      hideResumeBanner();
      void refreshResumeBanner();
      return;
    }
    const start = typeof window.__dailyStartGame === 'function' ? window.__dailyStartGame : null;
    if (!start) throw new Error('开局函数未就绪');
    const [{ ensureStocksLoaded }, { gameState }] = await Promise.all([
      import('./pack-store.js'),
      import('./state.js'),
    ]);
    const hasWindow = !!(data.window && Array.isArray(data.window.bars) && data.window.bars.length);
    if (hasWindow) ensureStocksLoaded(gameState).catch(() => {});
    else await ensureStocksLoaded(gameState);
    const draft = loadCloudGameDraft({ gameId: data.gameId, userId: uid });
    const resumeActions = draft && Array.isArray(draft.actions) ? draft.actions : null;
    await start({ cloud: data, resumeActions });
    const g = $('gameScreen');
    if (!(g && g.classList.contains('active'))) throw new Error('未能进入对局');
    hideResumeBanner();
  } catch (e) {
    showToast((e && e.message) || '恢复失败，请重试', 'error');
    setBusy(false);
  }
}

async function onAbandon() {
  if (busy || !current) return;
  const id = current.gameId;
  const daily = (current.gameKind || '') === 'daily';
  const guestLine = selectIsGuest(getAuthState()) ? '游客只有 1 局，放弃后要注册才能继续玩。' : '';
  const ok = await ctlConfirm(
    '放弃后这局作废，已消耗的韭币不退还，也不会计入榜单和战绩。' + (daily ? '今日挑战的机会不会恢复。' : '') + guestLine,
    { title: '放弃这局？', okLabel: '确认放弃', cancelLabel: '再想想', danger: true },
  );
  if (!ok || !current || current.gameId !== id) return;
  setBusy(true);
  try {
    await abandonCloudGame(id);
    hideResumeBanner();
    showToast('已放弃这局', 'info');
  } catch (e) {
    // 404/409: already gone or settled elsewhere → just resync the banner.
    if (e && (e.status === 404 || e.status === 409)) {
      hideResumeBanner();
      void refreshResumeBanner();
      showToast('这局已经结束了', 'info');
    } else {
      showToast((e && e.message) || '放弃失败，请重试', 'error');
      setBusy(false);
    }
  }
}

export function initResumeBanner() {
  if (inited) return;
  inited = true;
  const c = $('resumeGameContinueBtn');
  const a = $('resumeGameAbandonBtn');
  if (c) c.addEventListener('click', () => { void onContinue(); });
  if (a) a.addEventListener('click', () => { void onAbandon(); });
  const rawUid = () => { const p = selectPlayer(getAuthState()); return (p && p.id) || null; };
  let lastUid = rawUid();
  document.addEventListener('stockgame:auth-changed', () => {
    const uid = rawUid();
    if (uid !== lastUid) {
      lastUid = uid;
      hideResumeBanner(); // never show another user's session
    }
    if (userId()) {
      paintLocalResume(userId());
      scheduleRefresh();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleRefresh();
  });
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) scheduleRefresh(); });
  scheduleRefresh();
}
