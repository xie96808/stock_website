/** Start flow: fill-mode modal, progress, cloud create ∥ pack ensure, ACTIVE_GAME conflict.
 * Split from load-stocks.js (Architecture Phase 1).
 * attachDeferredStart still sets window.startGame as the modal wrapper (playAgain depends on it).
 */

import { getAuthState, openAuthModal, refreshMe, showToast, ensureGuestSession, selectPlayer, selectIsGuest } from './auth.js';
import { openCtlSheet, closeCtlSheet, shakeError, ensureCastbar } from './controls.js';
import { conflictProgressText } from './resume-meta.js';
import {
  createCloudGame,
  fetchActiveCloudGame,
  abandonCloudGame,
  loadCloudGameDraft,
  clearCloudGameDraft,
} from './game-sync.js';
import {
  createCloudSession,
  abandonCloudSession,
} from './game-play-usecase.js';
import {
  ensureStocksLoaded,
  prefetchStocksPack,
  packReady,
  scheduleDeferredPrefetch,
} from './pack-store.js';
import { amountWithCoinHtml } from './jiu-coin.js';
import { mountStakePicker, getStake, stakeEnabled } from './coin-stake.js';
import { stakeAffordable } from './coin-stake-pure.js';
import { guestPlayEnabled } from './guest-play.js';
import { planStart, START_PLAN, GUEST_AUTH_REASON } from './guest-play-pure.js';

function perfEnabled() {
  try {
    return localStorage.getItem('STOCKGAME_PERF') === '1';
  } catch {
    return false;
  }
}

function perfLog(label, ms, extra) {
  if (!perfEnabled()) return;
  const bit = extra ? ' ' + JSON.stringify(extra) : '';
  console.log('[perf]', label, Math.round(ms) + 'ms' + bit);
}

export function attachDeferredStart(startGame, gameState) {
  let locked = false;

  function modalEl() {
    return document.getElementById('fillModeModal');
  }

  function choosePane() {
    return document.getElementById('fillModeChoosePane');
  }

  function loadingPane() {
    return document.getElementById('fillModeLoadingPane');
  }

  function titleEl() {
    return document.getElementById('fillModeDialogTitle');
  }

  function conflictPane() {
    return document.getElementById('fillModeConflictPane');
  }

  function setProgress(pct, tip) {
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

  function showChooseView() {
    const choose = choosePane();
    const loading = loadingPane();
    const conflict = conflictPane();
    const title = titleEl();
    if (choose) choose.hidden = false;
    if (loading) loading.hidden = true;
    if (conflict) conflict.hidden = true;
    if (title) title.textContent = pendingGameKind === 'stake' ? '韭币局（日 K）' : '选择成交方式';
    setProgress(0, '股票资源加载中…');
    const modal = modalEl();
    if (modal) modal.classList.remove('is-loading');
  }

  function showLoadingView() {
    const choose = choosePane();
    const loading = loadingPane();
    const conflict = conflictPane();
    const title = titleEl();
    if (choose) choose.hidden = true;
    if (conflict) conflict.hidden = true;
    if (loading) loading.hidden = false;
    if (title) title.textContent = '正在开局';
    const modal = modalEl();
    if (modal) modal.classList.add('is-loading');
    setProgress(4, '准备中…');
  }

  function kindLabel(kind) {
    if (kind === 'daily') return '今日挑战';
    if (kind === 'stake') return '韭币局（日 K）';
    if (kind === 'oneshot') return '一把梭';
    if (kind === 'survival') return '生存模式';
    if (kind === 'puzzle') return '残局';
    return '经典练习';
  }

  function showConflictView(meta) {
    const choose = choosePane();
    const loading = loadingPane();
    const conflict = conflictPane();
    const title = titleEl();
    if (choose) choose.hidden = true;
    if (loading) loading.hidden = true;
    if (conflict) conflict.hidden = false;
    if (title) title.textContent = '已有云端对局';
    const modal = modalEl();
    if (modal) modal.classList.remove('is-loading');
    const activeKind = (meta && meta.gameKind) || 'classic';
    const wantKind = pendingGameKind || 'classic';
    const detail = document.getElementById('fillModeConflictDetail');
    if (detail) {
      const kindBit = kindLabel(activeKind);
      const fillLabel =
        activeKind === 'daily'
          ? ''
          : (meta && meta.fillMode === 'same_close' ? '当日收盘成交' : '次日开盘成交');
      // Mid-game the stock stays hidden (股票代码 ******, resume banner too), so the
      // conflict copy must not name it either.
      const stockBit = '';
      const draftBit = conflictProgressText(meta);
      const mismatch =
        activeKind !== wantKind
          ? ('当前活动局是「' + kindBit + '」，与本次要开的「' + kindLabel(wantKind) + '」不同。继续会回到原局；重新开始会放弃原局再开' + kindLabel(wantKind) + '。')
          : '';
      // 韭币局: the stake is already escrowed, so "重新开始" costs the player those coins.
      const stakeWarn = activeKind === 'stake' ? '放弃韭币局后，已投入的韭币不退。' : '';
      detail.textContent =
        ('玩法：' + kindBit + (fillLabel ? ' · ' + fillLabel : '') + stockBit + '。' + draftBit + '。') +
        (mismatch ? mismatch : '跨设备不保证同步未提交动作。') +
        (stakeWarn ? ' ' + stakeWarn : '');
    }
    const contBtn = document.getElementById('fillModeContinueBtn');
    const restartBtn = document.getElementById('fillModeRestartBtn');
    const contLabel = contBtn && contBtn.querySelector('.ctl-label');
    const restartLabel = restartBtn && restartBtn.querySelector('.ctl-label');
    if (contLabel) {
      contLabel.textContent =
        activeKind !== wantKind ? ('继续' + kindLabel(activeKind)) : '继续游戏';
    }
    if (restartLabel) {
      restartLabel.textContent =
        activeKind !== wantKind ? ('放弃并开' + kindLabel(wantKind)) : '重新开始';
    }
  }

  let conflictResolver = null;

  function askActiveGameConflict(meta) {
    return new Promise(function (resolve) {
      conflictResolver = resolve;
      showConflictView(meta || {});
    });
  }

  function resolveConflict(choice) {
    if (!conflictResolver) return;
    const r = conflictResolver;
    conflictResolver = null;
    r(choice);
  }

  function syncCreateCostNote() {
    const note = document.getElementById('playModeGuestNote');
    if (!note) return;
    if (guestRun) {
      // 游客先玩: no price tag, the one free game is the promise.
      note.textContent = '游客可免费体验 1 局经典局，不用注册。打完后注册，战绩和韭币都会保留。';
      return;
    }
    const cost = pendingGameKind === 'oneshot' ? 30 : 20; // survival also 20
    note.innerHTML =
      '云端对局每次新建消耗 ' +
      amountWithCoinHtml(cost, { size: 12 }) +
      '；继续未完成对局不扣费。放弃不退款。';
  }

  // 韭币局 ⇄ 传统模式 (20 韭币) switch inside the start modal: only between those two kinds, only while 韭币局 is live.
  async function syncStakeSwitch() {
    const btn = document.getElementById('stakeSwitchBtn');
    if (!btn) return;
    const swappable = (pendingGameKind === 'stake' || pendingGameKind === 'classic') && !guestRun;
    const on = swappable && (await stakeEnabled());
    btn.hidden = !on;
    if (on) {
      btn.textContent = pendingGameKind === 'stake' ? '传统模式 · 固定 20 韭币开局 ▾' : '← 回到韭币局（日 K）';
      btn.classList.toggle('is-back', pendingGameKind !== 'stake');
    }
  }

  window.switchStakeClassic = function () {
    if (locked) return;
    pendingGameKind = pendingGameKind === 'stake' ? 'classic' : 'stake';
    showChooseView();
    syncCreateCostNote();
    mountStakePicker(pendingGameKind === 'stake');
    syncStakeSwitch();
  };

  function openModal() {
    const modal = modalEl();
    if (!modal) return;
    showChooseView();
    syncCreateCostNote();
    mountStakePicker(pendingGameKind === 'stake');
    syncStakeSwitch();
    openCtlSheet(modal, { focusSelector: 'input[name="fillMode"]:checked' });
    prefetchStocksPack(gameState);
  }

  function closeModal() {
    const modal = modalEl();
    if (!modal) return;
    closeCtlSheet(modal).then(() => { if (modal.hidden) showChooseView(); });
  }

  function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function animateTo(targetPct, tip, ms) {
    return new Promise(function (resolve) {
      const fill = document.getElementById('fillLoadFill');
      const startPct = fill ? (parseFloat(fill.style.width) || 0) : 0;
      const from = Number.isFinite(startPct) ? startPct : 0;
      const to = Math.max(from, targetPct);
      const t0 = performance.now();
      const dur = Math.max(0, ms);
      if (dur <= 0) {
        setProgress(to, tip);
        resolve();
        return;
      }
      function frame(now) {
        const t = Math.min(1, (now - t0) / dur);
        const eased = 1 - Math.pow(1 - t, 2);
        setProgress(from + (to - from) * eased, tip);
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
  }

  let pendingGameKind = 'classic';
  /** True while the start modal is playing the guest's one free game (no price, no 韭币局 switch). */
  let guestRun = false;

  /** Where a tap on a start button goes for this visitor (registered / guest / login / register). */
  async function resolveStartPlan(kind, auth) {
    const enabled = await guestPlayEnabled();
    return planStart({ kind, enabled, status: auth.status, guest: auth.guest });
  }

  /** Close the start sheet (if open) and ask for a sign-up with the right explanation. */
  function askRegister(reason) {
    const modal = modalEl();
    if (modal && !modal.hidden) closeModal();
    openAuthModal('register', { reason });
  }

  async function openStartModal(gameKind) {
    pendingGameKind =
      gameKind === 'oneshot' ? 'oneshot' : gameKind === 'survival' ? 'survival' : gameKind === 'stake' ? 'stake' : 'classic';
    if (locked) return;
    let auth = getAuthState();
    // Avoid "not logged in" during unknown/refreshing bootstrap.
    if (!auth.ready || auth.status === 'refreshing' || auth.status === 'unknown') {
      try { auth = await refreshMe(); } catch { /* refreshMe settles locally */ }
    }
    const plan = await resolveStartPlan(pendingGameKind, auth);
    if (plan === START_PLAN.LOGIN) {
      guestRun = false;
      openAuthModal('login');
      return;
    }
    if (plan === START_PLAN.REGISTER_LIMIT) {
      guestRun = false;
      askRegister(GUEST_AUTH_REASON.LIMIT);
      return;
    }
    if (plan === START_PLAN.REGISTER_FEATURE) {
      guestRun = false;
      askRegister(GUEST_AUTH_REASON.FEATURE);
      return;
    }
    guestRun = plan === START_PLAN.GUEST_PLAY;
    openModal();
  }

  window.startGame = async function () {
    return openStartModal('classic');
  };

  window.startOneshotGame = async function () {
    return openStartModal('oneshot');
  };

  window.startSurvivalGame = async function () {
    return openStartModal('survival');
  };

  // 韭币局: falls back to the traditional modal when the feature is off (e.g. a stale shortcut or result button).
  window.startStakeGame = async function () {
    if (!(await stakeEnabled())) return openStartModal('classic');
    return openStartModal('stake');
  };

  window.cancelFillModeModal = function () {
    if (conflictResolver) {
      resolveConflict('cancel');
      closeModal();
      locked = false;
      return;
    }
    if (locked) return;
    closeModal();
  };

  window.continueActiveCloudGame = function () {
    resolveConflict('continue');
  };

  window.restartActiveCloudGame = function () {
    resolveConflict('restart');
  };

  window.confirmFillModeAndStart = function () {
    if (locked) return;
    locked = true;
    showLoadingView();

    const run = async function () {
      const tAll = performance.now();
      const fillInput = document.querySelector('input[name="fillMode"]:checked');
      const fillMode = fillInput && fillInput.value === 'same_close' ? 'same_close' : 'next_open';
      let auth = getAuthState();
      // Locked economy: cloud CREATE only; no silent local full-game substitute when logged out.
      if (!auth.ready || auth.status === 'refreshing' || auth.status === 'unknown') {
        try { auth = await refreshMe(); } catch { /* settled in refreshMe */ }
      }
      const cancelStart = (message) => {
        const cancelErr = new Error(message);
        cancelErr.code = 'USER_CANCELLED';
        return cancelErr;
      };
      const plan = await resolveStartPlan(pendingGameKind, auth);
      if (plan === START_PLAN.LOGIN) {
        openAuthModal('login');
        throw cancelStart('请先登录');
      }
      if (plan === START_PLAN.REGISTER_LIMIT || plan === START_PLAN.REGISTER_FEATURE) {
        askRegister(plan === START_PLAN.REGISTER_LIMIT ? GUEST_AUTH_REASON.LIMIT : GUEST_AUTH_REASON.FEATURE);
        throw cancelStart('请先注册');
      }
      if (plan === START_PLAN.GUEST_PLAY && !selectIsGuest(auth)) {
        // 游客先玩: the guest account is created only now, when the visitor actually starts (not when they merely
        // opened the sheet), so idle visitors never leave an account behind.
        setProgress(6, '准备游客体验…');
        try {
          auth = await ensureGuestSession();
        } catch (e) {
          if (e && e.code === 'RATE_LIMITED') {
            showToast(e.message || '当前网络开局过于频繁，请注册后再玩', 'error');
            askRegister(GUEST_AUTH_REASON.LIMIT);
          } else {
            openAuthModal('login'); // GUEST_DISABLED / old server / network: exactly today's behaviour
          }
          throw cancelStart('游客体验暂不可用');
        }
      }
      const player = selectPlayer(auth);
      if (!player) {
        openAuthModal('login');
        throw cancelStart('请先登录');
      }
      const wantCloud = true;
      const stake = pendingGameKind === 'stake' ? getStake() : null;
      if (stake != null && !stakeAffordable(stake, auth.user && auth.user.jiuCoinBalance)) {
        const poor = new Error('韭币不够，请调低投入');
        poor.code = 'INSUFFICIENT_FUNDS_LOCAL';
        throw poor;
      }

      const packAlreadyReady = packReady();
      setProgress(packAlreadyReady ? 55 : 8, packAlreadyReady ? '资源已就绪…' : '准备开局…');

      let cloudPromise = null;
      if (wantCloud) {
        setProgress(packAlreadyReady ? 62 : 18, '创建云端对局…');
        cloudPromise = createCloudSession(fillMode, {
          createHttp: createCloudGame,
          clearDraft: clearCloudGameDraft,
          gameKind: pendingGameKind,
          stake: stake,
        });
      }

      // Pack may still load for non-board features; R5 cloud window must not block enter.
      const packPromiseEnsure = ensureStocksLoaded(gameState, function (ratio) {
        const top = wantCloud ? 70 : 88;
        setProgress(8 + Math.max(0, Math.min(1, ratio)) * (top - 8), '股票资源加载中…');
      });

      let cloud = null;
      let resumeActions = null;
      if (wantCloud) {
        try {
          cloud = await cloudPromise;
        } catch (e) {
          if (e && (e.code === 'GUEST_GAME_LIMIT' || e.code === 'GUEST_RESTRICTED')) {
            // Our view of the guest was stale (e.g. the free game was used on another tab): resync, then ask to register.
            try { await refreshMe(); } catch { /* ignore */ }
            askRegister(e.code === 'GUEST_GAME_LIMIT' ? GUEST_AUTH_REASON.LIMIT : GUEST_AUTH_REASON.FEATURE);
            throw cancelStart('请先注册');
          }
          if (e && e.code === 'ACTIVE_GAME_EXISTS') {
            let active = e.details && e.details.game ? e.details.game : null;
            if (!active || !active.gameId) {
              active = await fetchActiveCloudGame();
            }
            if (!active || !active.gameId) throw e;

            const draft = loadCloudGameDraft({
              gameId: active.gameId,
              userId: player.id,
            });
            const decided = draft && draft.actions ? draft.actions.length : 0;
            // A guest has exactly one game: "重新开始" would burn it, so a guest always continues.
            const choice = selectIsGuest(auth) ? 'continue' : await askActiveGameConflict({
              fillMode: active.fillMode,
              stockName: active.stockName,
              stockCode: active.stockCode,
              decided: decided,
              draftDay: decided ? decided + 1 : 0,
              gameKind: active.gameKind || 'classic',
              protocolVersion: active.protocolVersion || '',
            });

            if (choice === 'cancel') {
              const cancelErr = new Error('已取消');
              cancelErr.code = 'USER_CANCELLED';
              throw cancelErr;
            }

            if (choice === 'continue') {
              cloud = active;
              resumeActions = draft && draft.actions ? draft.actions : [];
              showLoadingView();
              await animateTo(90, '恢复云端对局…', 120);
            } else {
              showLoadingView();
              setProgress(82, '放弃旧局…');
              await abandonCloudSession(active.gameId, {
                abandonHttp: abandonCloudGame,
                clearDraft: clearCloudGameDraft,
              });
              cloud = await createCloudSession(fillMode, {
                createHttp: createCloudGame,
                clearDraft: clearCloudGameDraft,
                gameKind: pendingGameKind,
                stake: stake,
              });
              resumeActions = null;
            }
          } else {
            throw e;
          }
        }
      }

      const canSeedFromWindow = !!(
        cloud &&
        cloud.window &&
        Array.isArray(cloud.window.bars) &&
        cloud.window.bars.length > 0
      );

      if (!canSeedFromWindow) {
        // Backward compatible: old servers without window still need the pack.
        await packPromiseEnsure;
        if (packAlreadyReady) {
          await animateTo(wantCloud ? 70 : 90, wantCloud ? '创建云端对局…' : '初始化模拟盘…', 120);
        } else {
          await animateTo(wantCloud ? 72 : 90, wantCloud ? '创建云端对局…' : '初始化模拟盘…', 80);
        }
      } else {
        packPromiseEnsure.catch(function (err) {
          console.warn('pack load (non-blocking)', err);
        });
        await animateTo(88, '进入对局…', 80);
      }

      setProgress(94, '进入对局…');
      if (cloud) {
        try {
          await refreshMe();
        } catch { /* ignore */ }
        await startGame({ cloud: cloud, resumeActions: resumeActions });
      } else {
        // Should not reach: guest/local path removed.
        throw new Error('需要登录后创建云端对局');
      }

      const game = document.getElementById('gameScreen');
      if (!(game && game.classList.contains('active'))) {
        throw new Error('game screen inactive');
      }
      setProgress(100, '即将进入…');
      await delay(60);
      closeModal();
      perfLog('start.total', performance.now() - tAll, {
        packReady: packAlreadyReady,
        cloud: !!cloud,
      });
    };

    run()
      .catch(function (err) {
        if (err && err.code === 'USER_CANCELLED') {
          showChooseView();
          return;
        }
        console.error(err);
        showChooseView();
        const msg = (err && err.message) ? err.message : '股票数据加载失败，请刷新后重试';
        showToast(msg, 'error');
        shakeError(document.getElementById('fillModeConfirmBtn'));
      })
      .finally(function () {
        locked = false;
      });
  };

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    const modal = modalEl();
    if (modal && !modal.hidden) window.cancelFillModeModal();
  });

  scheduleDeferredPrefetch(gameState);
  window.__stockgamePrefetchPack = function () {
    prefetchStocksPack(gameState);
  };
}

