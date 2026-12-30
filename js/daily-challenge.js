/** F01 每日同题挑战 — hub card + confirm + start/resume/leaderboard */
import { wrapAvatarHtml } from "./avatar-frame-pure.js";
import { titleChipHtml } from "./title-pure.js";
import { getAuthState, openAuthModal, showToast, refreshMe } from './auth.js';
import { openCtlSheet, closeCtlSheet, ctlConfirm } from './controls.js';
import { amountWithCoinHtml } from './jiu-coin.js';
import {
  abandonActiveCloudGame,
  loadCloudGameDraft,
} from './game-sync.js';
import { mustAwaitPackBeforeEnter } from './game-window-seed.js';
import {
  isGhostDuelEnabled,
  fetchGhostPreview,
  renderGhostDuelEntryHtml,
  wireGhostDuelEntry,
} from './ghost-duel.js';
import { dailyHomeEntryHidden } from './daily-challenge-pure.js';

export { dailyHomeEntryHidden };

/** Must match server DAILY_CHALLENGE_COST (classic create stays 20). */
export const DAILY_CHALLENGE_COST_UI = 50;

const MARKETING_LINE = '用完全相同的个股进行游戏！考验你的操作';
/** Shown until /daily-challenge returns. Not 「加载中…」 — that read as a stuck spinner. */
export const DAILY_CARD_PENDING = '全员同题 · 每天 1 次';

const CONFIRM_BODY =
  '同一只股票，同一段行情。每天只有一次机会，日榜前三有奖励。';

let dailyChallengeEnabled = false;
let statusCache = null;
let confirmResolver = null;
let startLocked = false;

export function isDailyChallengeEnabled() {
  return dailyChallengeEnabled;
}

/** Seed the flag from an already-fetched /config `features` object (no extra request). */
export function primeDailyChallengeFlag(features) {
  dailyChallengeEnabled = !!(features && features.dailyChallenge);
  return dailyChallengeEnabled;
}

/** Today's status for the homepage pill and the play-modes card. Null when the feature is off or the read fails. */
export async function fetchDailyChallengeStatus() {
  if (!dailyChallengeEnabled) return null;
  try {
    statusCache = (await dailyApi('/daily-challenge')).data;
    return statusCache;
  } catch (e) {
    if (e.code === 'DAILY_CHALLENGE_DISABLED' || e.status === 404) {
      dailyChallengeEnabled = false;
      statusCache = null;
    }
    return null;
  }
}

/** Drop the cached status and tell the homepage pill to re-read it. */
export function noteDailyChallengeFinished() {
  statusCache = null;
  try {
    document.dispatchEvent(new CustomEvent('stockgame:daily-finished'));
  } catch { /* no document */ }
}

export async function refreshDailyChallengeFlag() {
  try {
    const res = await fetch('/api/v1/config', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const json = await res.json().catch(() => ({}));
    dailyChallengeEnabled = !!(json?.data?.features?.dailyChallenge);
  } catch {
    dailyChallengeEnabled = false;
  }
  return dailyChallengeEnabled;
}

function cardEl() {
  return document.getElementById('dailyChallengeCard');
}

function boardEl() {
  return document.getElementById('dailyChallengeBoard');
}

function boardModalEl() {
  return document.getElementById('dailyChallengeBoardModal');
}

function boardBtnEl() {
  return document.getElementById('dailyChallengeBoardBtn');
}

function hideSurfaces() {
  const card = cardEl();
  if (card) card.hidden = true;
  const btn = boardBtnEl();
  if (btn) btn.hidden = true;
  hideDailyChallengeBoard();
}

function isBoardModalOpen() {
  const modal = boardModalEl();
  return !!(modal && !modal.hidden);
}


function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `daily-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function dailyApi(path, { method = 'GET', body, headers = {} } = {}) {
  const auth = getAuthState();
  const h = { Accept: 'application/json', ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (auth.csrfToken) h['X-CSRF-Token'] = auth.csrfToken;
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return { ok: true, status: 204, data: null };
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `HTTP ${res.status}`);
    err.code = json?.error?.code;
    err.status = res.status;
    err.payload = json;
    err.details = json?.error?.details;
    throw err;
  }
  return { ok: true, status: res.status, data: json.data };
}

function challengeCost(d) {
  const n = Number(d?.cost);
  return Number.isFinite(n) && n > 0 ? n : DAILY_CHALLENGE_COST_UI;
}

function syncCardBadge(cost) {
  const badge = document.querySelector('#dailyChallengeCard .jiu-price-badge');
  if (badge) {
    badge.setAttribute('data-jiu-price', String(cost));
    badge.setAttribute('aria-label', `消耗 ${cost} 韭币`);
    badge.innerHTML = amountWithCoinHtml(cost, { size: 12 });
  }
  const laneCost = document.querySelector('#dailyChallengeCard .lane-cost');
  const n = document.querySelector('#dailyChallengeCard .lane-cost-n');
  if (laneCost) laneCost.setAttribute('aria-label', `消耗 ${cost} 韭币`);
  if (n) n.textContent = String(cost);
}

export async function refreshDailyChallengeCard() {
  const card = cardEl();
  if (!card) return;
  if (!dailyChallengeEnabled) {
    hideSurfaces();
    return;
  }
  card.hidden = false;
  const boardBtn = boardBtnEl();
  if (boardBtn) boardBtn.hidden = false;
  const stateEl = document.getElementById('dailyChallengeCardState');
  const ctaEl = document.getElementById('dailyChallengeCardCta');
  if (stateEl && (!stateEl.textContent.trim() || stateEl.textContent.trim() === '加载中…')) {
    stateEl.textContent = DAILY_CARD_PENDING;
  }
  try {
    statusCache = await fetchDailyChallengeStatus();
    if (!dailyChallengeEnabled) {
      hideSurfaces();
      return;
    }
    if (!statusCache) throw new Error('status');
  } catch (e) {
    if (e.code === 'DAILY_CHALLENGE_DISABLED' || e.status === 404) {
      dailyChallengeEnabled = false;
      hideSurfaces();
      return;
    }
    if (stateEl) stateEl.textContent = '状态加载失败，点此重试';
    if (ctaEl) ctaEl.textContent = '重试';
    return;
  }

  const d = statusCache;
  const cost = challengeCost(d);
  syncCardBadge(cost);
  // Compact sheet: one subtitle line (remaining / status); 日榜 on its own row below.

  if (!d.ready) {
    card.classList.add('is-disabled');
    if (stateEl) {
      stateEl.hidden = false;
      stateEl.textContent = d.message || '今日挑战准备中';
    }
    if (ctaEl) ctaEl.textContent = '稍候';
    return;
  }
  card.classList.remove('is-disabled');

  if (d.activeGame) {
    if (stateEl) {
      stateEl.hidden = false;
      stateEl.textContent = '进行中 · 可继续';
    }
    if (ctaEl) ctaEl.textContent = '继续';
  } else if (d.attempt && (d.attempt.status === 'settled' || d.attempt.status === 'settle_late')) {
    const ppm = d.attempt.returnPpm;
    const pct = ppm == null ? '—' : (ppm / 10000).toFixed(2) + '%';
    if (stateEl) {
      stateEl.hidden = false;
      stateEl.textContent = `已结算 · ${pct}`;
    }
    if (ctaEl) ctaEl.textContent = '查看';
  } else if (d.remainingChance === 0) {
    if (stateEl) {
      stateEl.hidden = false;
      stateEl.textContent = '今日机会已用完';
    }
    if (ctaEl) ctaEl.textContent = '查看';
  } else {
    const left = d.remainingChance == null ? 1 : d.remainingChance;
    if (stateEl) {
      stateEl.hidden = false;
      stateEl.textContent = `剩余 ${left} 次 · 无反悔`;
    }
    if (ctaEl) ctaEl.textContent = '开始';
  }
}

/** 今日挑战榜收益列: signed (+13.05% / −2.10%) so it reads like the rest of the app. */
export function formatDcReturn(returnPct, returnPpm) {
  const n = Number(returnPct);
  if (returnPct == null || returnPct === '' || !Number.isFinite(n)) return '—';
  const ppm = Number.isFinite(Number(returnPpm)) ? Number(returnPpm) : Math.round(n * 10000);
  if (ppm > 0) return `+${returnPct}%`;
  return `${returnPct}%`;
}

/** Red for gains, green for losses (A-share convention, same tokens as the result page). */
export function dcReturnTone(returnPpm) {
  const n = Number(returnPpm);
  if (!Number.isFinite(n) || n === 0) return '';
  return n > 0 ? 'positive' : 'negative';
}

function ensureConfirmModal() {
  if (document.getElementById('dailyChallengeConfirmModal')) return;
  const wrap = document.createElement('div');
  wrap.id = 'dailyChallengeConfirmModal';
  wrap.className = 'jiu-coin-modal daily-challenge-confirm-modal';
  wrap.hidden = true;
  wrap.innerHTML = `
    <div class="jiu-coin-dialog" role="dialog" aria-modal="true" aria-labelledby="dailyChallengeConfirmTitle">
      <button type="button" class="office-cross" id="dailyChallengeConfirmCloseX" aria-label="关闭"></button>
      <h2 id="dailyChallengeConfirmTitle">今日挑战 · 操盘任务书</h2>
      <div class="office-banner" aria-hidden="true"></div>
      <p class="jiu-coin-modal-body" id="dailyChallengeConfirmBody"></p>
      <p class="daily-challenge-confirm-cost" id="dailyChallengeConfirmCost"></p>
      <div class="jiu-coin-modal-actions">
        <button type="button" class="jiu-coin-secondary ctl ctl-secondary" id="dailyChallengeConfirmCancel" data-ctl-kind="secondary" data-state="default"><span class="ctl-label">取消</span></button>
        <button type="button" class="jiu-coin-primary ctl ctl-primary" id="dailyChallengeConfirmOk" data-ctl-kind="primary" data-state="default"><span class="ctl-label">开始游戏</span></button>
      </div>
    </div>`;
  document.body.appendChild(wrap);

  const close = () => resolveConfirm(false);
  document.getElementById('dailyChallengeConfirmCancel')?.addEventListener('click', close);
  document.getElementById('dailyChallengeConfirmCloseX')?.addEventListener('click', close);
  document.getElementById('dailyChallengeConfirmOk')?.addEventListener('click', () => resolveConfirm(true));
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) close();
  });
}

function resolveConfirm(ok) {
  const modal = document.getElementById('dailyChallengeConfirmModal');
  if (modal && !modal.hidden) closeCtlSheet(modal);
  if (!confirmResolver) return;
  const r = confirmResolver;
  confirmResolver = null;
  r(ok);
}

function askFreshStartConfirm(cost) {
  ensureConfirmModal();
  const modal = document.getElementById('dailyChallengeConfirmModal');
  const body = document.getElementById('dailyChallengeConfirmBody');
  const costEl = document.getElementById('dailyChallengeConfirmCost');
  if (body) body.textContent = CONFIRM_BODY;
  const auth = getAuthState();
  const bal = auth?.user?.jiuCoinBalance;
  const balBit =
    bal == null || Number.isNaN(Number(bal))
      ? ''
      : ` · 当前余额 ${amountWithCoinHtml(bal, { size: 14 })}`;
  if (costEl) {
    costEl.innerHTML = `本次消耗 ${amountWithCoinHtml(cost, { size: 14 })}${balBit}`;
  }
  return new Promise((resolve) => {
    confirmResolver = resolve;
    if (modal) {
      openCtlSheet(modal, { focusSelector: '#dailyChallengeConfirmOk' });
    } else {
      resolve(false);
    }
  });
}

function fillModalEl() {
  return document.getElementById('fillModeModal');
}

function setFillProgress(pct, tip) {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  const fill = document.getElementById('fillLoadFill');
  const bar = document.getElementById('fillLoadBar');
  const pctEl = document.getElementById('fillLoadPct');
  const tipEl = document.getElementById('fillLoadTip');
  if (fill) fill.style.width = p + '%';
  if (bar) bar.setAttribute('aria-valuenow', String(p));
  if (pctEl) pctEl.textContent = p + '%';
  if (tipEl && tip) tipEl.textContent = tip;
}

function showFillLoadingOnly() {
  const modal = fillModalEl();
  if (!modal) return;
  const choose = document.getElementById('fillModeChoosePane');
  const loading = document.getElementById('fillModeLoadingPane');
  const conflict = document.getElementById('fillModeConflictPane');
  const title = document.getElementById('fillModeDialogTitle');
  if (choose) choose.hidden = true;
  if (conflict) conflict.hidden = true;
  if (loading) loading.hidden = false;
  if (title) title.textContent = '正在开局';
  modal.classList.add('is-loading');
  openCtlSheet(modal);
  setFillProgress(6, '准备今日挑战…');
}

function closeFillModal() {
  const modal = fillModalEl();
  if (!modal) return;
  closeCtlSheet(modal);
  modal.classList.remove('is-loading');
  const choose = document.getElementById('fillModeChoosePane');
  const loading = document.getElementById('fillModeLoadingPane');
  const conflict = document.getElementById('fillModeConflictPane');
  if (choose) choose.hidden = false;
  if (loading) loading.hidden = true;
  if (conflict) conflict.hidden = true;
  setFillProgress(0, '股票资源加载中…');
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function actionStrings(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((a) => (typeof a === 'string' ? a : a && a.action))
    .filter((a) => typeof a === 'string');
}

/**
 * Enter a cloud daily game.
 * `resumeActions` (when passed) is the server record and wins over a local draft.
 * `viewOnly` replays an already settled game and must not submit finish again.
 */
async function startCloudFromMeta(cloud, { resumeActions: explicit, viewOnly = false } = {}) {
  const runner =
    typeof window.__dailyStartGame === 'function'
      ? window.__dailyStartGame
      : typeof window.startGame === 'function'
        ? window.startGame
        : null;
  if (!runner) {
    showToast('开局函数未就绪', 'error');
    return false;
  }
  const { ensureStocksLoaded } = await import('./pack-store.js');
  const { gameState } = await import('./state.js');
  // R5: GameWindowDTO seeds the board; pack must not block enter (classic start-flow parity).
  if (mustAwaitPackBeforeEnter(cloud)) {
    await ensureStocksLoaded(gameState);
  } else {
    ensureStocksLoaded(gameState).catch((err) => {
      console.warn('pack load (non-blocking, daily)', err);
    });
  }
  let resumeActions = null;
  if (Array.isArray(explicit)) {
    resumeActions = explicit;
  } else if (!viewOnly) {
    const auth = getAuthState();
    const draft = loadCloudGameDraft({
      gameId: cloud.gameId,
      userId: auth?.user?.id,
    });
    resumeActions = draft && Array.isArray(draft.actions) ? draft.actions : null;
  }
  if (viewOnly && cloud?.gameId) {
    const { markCloudViewOnly } = await import('./game-play-usecase.js');
    markCloudViewOnly(cloud.gameId);
  }
  if (typeof window.__dailyStartGame === 'function') {
    await window.__dailyStartGame({ cloud, resumeActions });
  } else {
    await runner({ cloud, resumeActions });
  }
  return true;
}

async function createOrResumeDaily() {
  const key = newIdempotencyKey();
  const data = (
    await dailyApi('/daily-challenge/games', {
      method: 'POST',
      body: {},
      headers: { 'Idempotency-Key': key },
    })
  ).data;
  const game = data.game;
  if (game && game.status && game.status !== 'active') {
    const err = new Error('今日正式机会已使用');
    err.code = 'DAILY_CHANCE_USED';
    throw err;
  }
  return game;
}

/** Fresh start: confirm → progress bar → create → enter game. */
async function runFreshDailyStart() {
  const cost = challengeCost(statusCache);
  const ok = await askFreshStartConfirm(cost);
  if (!ok) return;

  showFillLoadingOnly();
  try {
    setFillProgress(18, '创建今日挑战…');
    const { ensureStocksLoaded, packReady } = await import('./pack-store.js');
    const { gameState } = await import('./state.js');
    const packPromise = ensureStocksLoaded(gameState, (ratio) => {
      setFillProgress(18 + Math.max(0, Math.min(1, ratio)) * 50, '股票资源加载中…');
    });
    const game = await createOrResumeDaily();
    if (mustAwaitPackBeforeEnter(game)) {
      await packPromise;
      setFillProgress(packReady() ? 88 : 92, '进入对局…');
    } else {
      packPromise.catch((err) => {
        console.warn('pack load (non-blocking, daily)', err);
      });
      setFillProgress(88, '进入对局…');
    }
    await refreshMe().catch(() => {});
    await startCloudFromMeta(game);
    setFillProgress(100, '即将进入…');
    await delay(60);
    closeFillModal();
    await refreshDailyChallengeCard();
  } catch (e) {
    closeFillModal();
    throw e;
  }
}

async function handleActiveConflict(activeGame) {
  const kind = activeGame.gameKind === 'daily' ? '今日挑战' : '经典练习';
  const okContinue = await ctlConfirm(
    `已有进行中的云端对局（${kind}）。\n\n确定：继续原局\n取消：可再选是否放弃原局后新开今日挑战`
  );
  if (okContinue) {
    await startCloudFromMeta(activeGame);
    return;
  }
  const okAbandon = await ctlConfirm(
    '要放弃当前云端对局并开启今日挑战吗？放弃不退韭币；若原局也是今日挑战，今日机会不恢复。'
  );
  if (!okAbandon) return;
  await abandonActiveCloudGame();
  await runFreshDailyStart();
}

export async function onDailyChallengeCardClick() {
  if (!dailyChallengeEnabled || startLocked) return;
  const auth = getAuthState();
  if (!auth?.user) {
    showToast('登录后才能参加今日挑战', 'error');
    openAuthModal('login');
    return;
  }

  await refreshDailyChallengeCard();
  const d = statusCache;
  if (!d?.ready) {
    showToast(d?.message || '今日挑战准备中', 'error');
    return;
  }

  // Settled / late → 查看结果 (not the day board; 查看日榜 is a separate control).
  if (d.attempt && (d.attempt.status === 'settled' || d.attempt.status === 'settle_late')) {
    await viewSettledDailyResult();
    return;
  }

  // Resume: no first-time confirm (chance already consumed).
  if (d.activeGame) {
    await startCloudFromMeta(d.activeGame);
    return;
  }

  if (d.remainingChance === 0) {
    await viewSettledDailyResult();
    return;
  }

  startLocked = true;
  try {
    if (d.cloudActiveGame && d.cloudActiveGame.gameKind !== 'daily') {
      await handleActiveConflict(d.cloudActiveGame);
      await refreshMe().catch(() => {});
      await refreshDailyChallengeCard();
      return;
    }
    await runFreshDailyStart();
  } catch (e) {
    if (e.code === 'ACTIVE_GAME_EXISTS' && e.details?.game) {
      await handleActiveConflict(e.details.game);
      return;
    }
    if (e.code === 'INSUFFICIENT_FUNDS') {
      showToast(e.message || '韭币不足', 'error');
      return;
    }
    if (e.code === 'DAILY_CHANCE_USED') {
      showToast(e.message || '今日机会已用完', 'error');
      await refreshDailyChallengeCard();
      noteDailyChallengeFinished();
      return;
    }
    showToast(e.message || '开局失败', 'error');
  } finally {
    startLocked = false;
  }
}

function presetAvatarUrl(row) {
  const n = String(row?.avatarId || 1).padStart(2, '0');
  return `images/avatars/${n}.png`;
}

function avatarUrl(row) {
  if (!row) return presetAvatarUrl(null);
  if (row.avatarUrl) return row.avatarUrl;
  return presetAvatarUrl(row);
}

async function viewSettledDailyResult() {
  const attemptStatus = statusCache?.attempt?.status;
  const gameId = statusCache?.attempt?.gameId;
  if (!gameId || (attemptStatus !== 'settled' && attemptStatus !== 'settle_late')) {
    showToast('今日挑战已完成', 'info');
    return;
  }
  try {
    const data = (await dailyApi(`/games/${gameId}`)).data;
    if (!data || (data.status !== 'settled' && data.status !== 'settle_late')) {
      showToast('今日挑战已完成', 'info');
      return;
    }
    const actions = actionStrings(data.actions);
    const entered = await startCloudFromMeta(data, { resumeActions: actions, viewOnly: true });
    if (!entered) return;
    const { getSession } = await import('./game-session.js');
    const session = getSession();
    const days = session.gameDays || 30;
    const replayed = session.currentDay >= days && (session.actions || []).length >= days - 1;
    if (!replayed) {
      if (typeof window.showHome === 'function') window.showHome();
      showToast('今日挑战已完成', 'info');
      return;
    }
    if (typeof window.finishSettle === 'function') window.finishSettle();
  } catch (e) {
    if (typeof window.showHome === 'function') window.showHome();
    const ppm = statusCache?.attempt?.returnPpm;
    const pct = ppm == null ? '' : `收益 ${(ppm / 10000).toFixed(2)}%`;
    showToast(e.message || pct || '今日挑战已完成', 'info');
  }
}

export function onDailyChallengeBoardClick(ev) {
  if (ev) {
    ev.preventDefault();
    ev.stopPropagation();
  }
  if (isBoardModalOpen()) {
    hideDailyChallengeBoard();
    return;
  }
  void showDailyChallengeBoard();
}

let boardModalWired = false;
function ensureBoardModalDismiss() {
  if (boardModalWired) return;
  const modal = boardModalEl();
  if (!modal) return;
  boardModalWired = true;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideDailyChallengeBoard();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isBoardModalOpen()) hideDailyChallengeBoard();
  });
}

export async function showDailyChallengeBoard() {
  if (!dailyChallengeEnabled) return;
  ensureBoardModalDismiss();
  const board = boardEl();
  const modal = boardModalEl();
  if (!board && !modal) return;
  if (board) board.hidden = false;
  if (modal) {
    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
  }
  const body = document.getElementById('dailyChallengeBoardBody');
  const title = document.getElementById('dailyChallengeBoardTitle');
  if (body) body.innerHTML = '<p class="daily-challenge-board-loading">加载中…</p>';
  try {
    const data = (await dailyApi('/daily-challenge/leaderboard')).data;
    if (title) {
      title.textContent = data.ready
        ? `今日挑战榜 · ${data.date}${data.boardUnlocked ? '' : '（截止前摘要）'}`
        : '今日挑战榜';
    }
    if (!data.ready) {
      if (body) body.innerHTML = `<p>${data.message || '今日挑战准备中'}</p>`;
      await appendGhostDuelEntry(body);
      return;
    }
    if (!data.entries?.length) {
      if (body) {
        body.innerHTML = `<p>暂无上榜成绩（参与 ${data.total || 0}）</p>`;
      }
      await appendGhostDuelEntry(body);
      return;
    }
    const rows = data.entries
      .map((e) => {
        const mdd = e.mddPpm == null ? '—' : (e.mddPpm / 10000).toFixed(2) + '%';
        return `<tr>
          <td>${e.rank}</td>
          <td class="daily-challenge-nick-cell">
            <span class="daily-challenge-nick-inner">
              ${wrapAvatarHtml(`<img class="dc-avatar" src="${escapeAttr(avatarUrl(e))}" alt="" loading="lazy" decoding="async" width="28" height="28" onerror="this.onerror=null;this.src='${escapeAttr(presetAvatarUrl(e))}'">`, e.avatarFrame, e.avatarMedal)}
              <span>${escapeHtml(e.nickname || '玩家')}${titleChipHtml(e.shopTitle)}</span>
            </span>
          </td>
          <td class="dc-ret ${dcReturnTone(e.returnPpm)}">${formatDcReturn(e.returnPct, e.returnPpm)}</td>
          <td>${mdd}</td>
        </tr>`;
      })
      .join('');
    if (body) {
      body.innerHTML = `
        <p class="daily-challenge-board-meta">上榜 ${data.total} 人 · 收益率↓ / 回撤↑ · 密集排名</p>
        <table class="daily-challenge-table">
          <thead><tr><th>名次</th><th>昵称</th><th>收益</th><th>最大回撤</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>`;
    }
    await appendGhostDuelEntry(body);
  } catch (e) {
    if (body) body.innerHTML = `<p>${escapeHtml(e.message || '加载失败')}</p>`;
  }
}

async function appendGhostDuelEntry(body) {
  if (!body || !isGhostDuelEnabled()) return;
  try {
    const preview = await fetchGhostPreview();
    const html = renderGhostDuelEntryHtml(preview);
    if (!html) return;
    body.insertAdjacentHTML('beforeend', html);
    wireGhostDuelEntry(body);
  } catch (err) {
    console.warn('ghost duel entry', err);
  }
}

export function hideDailyChallengeBoard() {
  const board = boardEl();
  if (board) board.hidden = true;
  const modal = boardModalEl();
  if (modal) {
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, '&#39;');
}
