/** Cloud game HTTP adapter: create / finish / abandon / decision / rewind + light retry.
 * Save-status DOM is injectable (default paints #cloudSaveStatus). Session finish
 * body/patch shaping lives in game-play-usecase (Wave C · C2).
 */
import { api, getAuthState, selectPlayer } from "./auth.js";
import { gameState } from "./state.js";
import { getSession, patchSession } from "./game-session.js";
import {
  CLOUD_DRAFT_KEY,
  normalizeDraftActions,
  saveCloudGameDraft,
  loadCloudGameDraft,
  clearCloudGameDraft,
} from "./cloud-draft.js";
import { saveResumeHint, clearResumeHint } from "./resume-hint.js";
import { RESUMABLE_KINDS } from "./resume-meta.js";
import {
  buildCloudFinishBody,
  sessionPatchFromCloudFinish,
} from "./game-play-usecase.js";

export {
  CLOUD_DRAFT_KEY,
  normalizeDraftActions,
  saveCloudGameDraft,
  loadCloudGameDraft,
  clearCloudGameDraft,
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function newIdempotencyKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function apiWithHeaders(path, { method = "GET", body, headers = {} } = {}) {
  const auth = getAuthState();
  const h = { Accept: "application/json", ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (auth.csrfToken) h["X-CSRF-Token"] = auth.csrfToken;
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: "same-origin",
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
  return { ok: true, status: res.status, data: json.data, requestId: json.requestId };
}

/** Create a cloud game for the logged-in user (or the guest playing their one free game). */
export async function createCloudGame(fillMode, { gameKind, stake } = {}) {
  const auth = getAuthState();
  if (!selectPlayer(auth)) throw new Error("未登录，无法创建云端对局");
  const key = newIdempotencyKey();
  const body = { fillMode };
  if (gameKind && gameKind !== "classic") body.gameKind = gameKind;
  if (gameKind === "stake" && Number.isFinite(stake)) body.stake = stake;
  const { data, status } = await apiWithHeaders("/games", {
    method: "POST",
    body,
    headers: { "Idempotency-Key": key },
  });
  if (!data?.gameId) throw new Error("开局响应无效");
  return { ...data, httpStatus: status, createKey: key };
}

/** Default save-status chrome (view). Overridable via setSaveStatusUiHandler. */
export function paintCloudSaveStatus(session = getSession()) {
  const el = document.getElementById("cloudSaveStatus");
  if (!el) return;
  if (!session.cloudMode) {
    if (session.practiceOnly) {
      el.hidden = false;
      el.className = "cloud-save-status status-idle";
      el.textContent = "本地练习（本局不保存到云端）";
      return;
    }
    el.hidden = true;
    el.textContent = "";
    return;
  }
  const map = {
    saving: "云端战绩保存中…",
    saved: "云端战绩已保存",
    retry: "保存失败，正在重试…",
    fail: `云端保存失败${session.saveError ? "：" + session.saveError : ""}`,
  };
  el.hidden = false;
  el.className = "cloud-save-status status-" + (session.saveStatus || "idle");
  el.textContent = map[session.saveStatus] || "云端对局进行中";
  if (session.saveStatus === "fail" && typeof window !== "undefined" && typeof window.retrySettleSave === "function") {
    // A finished game that failed to save must never be silent: offer an explicit retry.
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cloud-save-retry";
    btn.textContent = "重试保存";
    btn.addEventListener("click", () => window.retrySettleSave());
    el.appendChild(document.createTextNode(" "));
    el.appendChild(btn);
  }
}

let saveStatusUiHandler = paintCloudSaveStatus;

/** Inject save-status UI (tests / alternate chrome). Pass null/non-function to restore default. */
export function setSaveStatusUiHandler(handler) {
  saveStatusUiHandler = typeof handler === "function" ? handler : paintCloudSaveStatus;
}

export function updateSaveStatusUi() {
  try {
    saveStatusUiHandler(getSession());
  } catch (err) {
    console.warn("save-status UI handler failed", err);
  }
}

/** Finish cloud game with retries on network / 5xx. */
export async function finishCloudGame() {
  if (!gameState.cloudMode || !gameState.cloudGameId) {
    patchSession({ saveStatus: null });
    updateSaveStatusUi();
    return null;
  }
  const gameId = gameState.cloudGameId;
  const finishKey = newIdempotencyKey();
  const { isPuzzle, isEventV1, body } = buildCloudFinishBody(gameState);
  const delays = [1000, 3000, 10000];
  patchSession({ saveStatus: "saving", saveError: null });
  updateSaveStatusUi();

  let lastErr = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      let data;
      let status;
      if (isPuzzle) {
        ({ data, status } = await apiWithHeaders(`/puzzles/games/${gameId}/finish`, {
          method: "POST",
          body,
        }));
      } else if (isEventV1) {
        ({ data, status } = await apiWithHeaders(`/games/${gameId}/finish`, {
          method: "POST",
          body,
          headers: { "Idempotency-Key": finishKey },
        }));
      } else {
        ({ data, status } = await api(`/games/${gameId}/finish`, {
          method: "POST",
          body,
        }));
      }
      patchSession(sessionPatchFromCloudFinish(data, { isPuzzle }));
      if (data && data.stake) import("./coin-stake-ui.js").then((m) => m.afterStakeSettled()).catch(() => {});
      import("./achievements.js").then((m) => m.refreshAchievements({ force: true })).catch(() => {});
      if (isPuzzle && data) {
        // 残局首通 / 三星奖励：每笔各弹一张「获得韭币」卡片（回放不会重复发，卡片也按关卡去重）
        import("./coin-gain-pure.js")
          .then(({ puzzleGains }) => {
            const gains = puzzleGains(data);
            if (gains.length) return import("./jiu-coin.js").then((m) => m.announceCoinGains(gains));
          })
          .catch(() => {});
      }
      if (data && data.inviteReward) {
        import("./invite.js").then((m) => m.onInviteReward(data.inviteReward)).catch(() => {});
      }
      clearCloudGameDraft(gameId);
      clearResumeHint(gameId);
      updateSaveStatusUi();
      if (!isPuzzle) {
        import("./leaderboard.js")
          .then((m) => m.invalidateLeaderboardClientCache?.())
          .catch(() => {});
      }
      return { data, status };
    } catch (e) {
      lastErr = e;
      const retryable = !e.status || e.status >= 500 || e.status === 429;
      if (!retryable || attempt === delays.length) {
        patchSession({ saveStatus: "fail", saveError: e.message || "保存失败" });
        updateSaveStatusUi();
        return null;
      }
      patchSession({ saveStatus: "retry", saveError: e.message || "网络异常，重试中…" });
      updateSaveStatusUi();
      await sleep(e.status === 429 ? delays[attempt] * 2 : delays[attempt]);
    }
  }
  patchSession({ saveStatus: "fail", saveError: lastErr?.message || "保存失败" });
  updateSaveStatusUi();
  return null;
}

export async function fetchMyGames(params = {}) {
  const q = new URLSearchParams();
  if (params.fillMode) q.set("fillMode", params.fillMode);
  if (params.limit) q.set("limit", String(params.limit));
  if (params.cursor) q.set("cursor", params.cursor);
  const qs = q.toString();
  const { data } = await api(`/me/games${qs ? `?${qs}` : ""}`);
  return data;
}

export async function fetchMyStats(params = {}) {
  const q = new URLSearchParams();
  if (params.fillMode) q.set("fillMode", params.fillMode);
  const qs = q.toString();
  const { data } = await api(`/me/stats${qs ? `?${qs}` : ""}`);
  return data;
}

/** Active cloud session metadata (seed), or null. */
export async function fetchActiveCloudGame() {
  const auth = getAuthState();
  if (!selectPlayer(auth)) return null;
  const { data } = await api("/games/active");
  return data?.gameId ? data : null;
}

export async function abandonCloudGame(gameId) {
  const auth = getAuthState();
  if (!selectPlayer(auth) || !gameId) return null;
  await api(`/games/${gameId}/abandon`, { method: "POST" });
  clearCloudGameDraft(gameId);
  clearResumeHint(gameId);
  return gameId;
}

export async function abandonActiveCloudGame() {
  const auth = getAuthState();
  if (!selectPlayer(auth)) return null;
  const data = await fetchActiveCloudGame();
  if (!data?.gameId) return null;
  return abandonCloudGame(data.gameId);
}


/** Persist current in-memory cloud game progress (no-op if not cloud).
 * Adapter only — localStorage I/O stays in cloud-draft (single writer). */
export function persistCurrentCloudDraft() {
  if (!gameState.cloudMode || !gameState.cloudGameId) return false;
  const player = selectPlayer(getAuthState());
  if (!player?.id) return false;
  const wrote = saveCloudGameDraft({
    gameId: gameState.cloudGameId,
    userId: player.id,
    fillMode: gameState.fillMode,
    actions: gameState.actions,
    ruleVersion: gameState.ruleVersion,
    datasetVersion: gameState.datasetVersion,
    coalesce: true,
  });
  const kind = gameState.gameKind || "classic";
  if (RESUMABLE_KINDS.includes(kind)) {
    saveResumeHint({
      userId: player.id,
      gameId: gameState.cloudGameId,
      gameKind: kind,
      fillMode: gameState.fillMode,
      gameDays: gameState.gameDays || 30,
      protocolVersion: gameState.protocolVersion,
      actionsLength: Array.isArray(gameState.actions) ? gameState.actions.length : 0,
      ready: false,
    });
  }
  return wrote;
}

function newIdempotencyKeyLocal() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** event-v1: append one decision; returns state DTO */
export async function appendCloudDecision(action, expectedRevision) {
  const gameId = gameState.cloudGameId;
  if (!gameId) throw new Error("无云端对局");
  const key = newIdempotencyKeyLocal();
  const { data } = await apiWithHeaders(`/games/${gameId}/decisions`, {
    method: "POST",
    body: { action, expectedRevision },
    headers: { "Idempotency-Key": key },
  });
  return data;
}

/** F03 rewind */
export async function rewindCloudGame(expectedRevision, { idempotencyKey, payWith } = {}) {
  const gameId = gameState.cloudGameId;
  if (!gameId) throw new Error("无云端对局");
  const key = idempotencyKey || newIdempotencyKeyLocal();
  // Track R3: only a ticket rewind sends payWith; the coin request body stays exactly as before.
  const body = payWith === "ticket" ? { expectedRevision, payWith: "ticket" } : { expectedRevision };
  const { data } = await apiWithHeaders(`/games/${gameId}/rewind`, {
    method: "POST",
    body,
    headers: { "Idempotency-Key": key },
  });
  return { data, idempotencyKey: key };
}

export async function fetchGameState(gameId) {
  const { data } = await api(`/games/${gameId}/state`);
  return data;
}

export async function fetchServerConfigFeatures() {
  try {
    const res = await fetch("/api/v1/config", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    const json = await res.json().catch(() => ({}));
    return json?.data?.features || {};
  } catch {
    return {};
  }
}
