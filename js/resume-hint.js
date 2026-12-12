/**
 * Local snapshot of the in-progress cloud game, so the home banner and the
 * primary button can paint before GET /games/active returns.
 * Keyed by userId — never shown for a different account. The server remains
 * the source of truth and overwrites or clears this on the next refresh.
 */

export const RESUME_HINT_KEY = 'stockgame.resumeHint.v1';

const KINDS = new Set(['classic', 'oneshot', 'survival', 'daily', 'stake']);

let allowDraftFallback = true;

export function draftFallbackAllowed() {
  return allowDraftFallback;
}

export function normalizeResumeHint(input) {
  if (!input || input.userId == null || !input.gameId) return null;
  const kind = input.gameKind || 'classic';
  if (!KINDS.has(kind)) return null;
  const actionsLength = input.actionsLength == null || input.actionsLength === ''
    ? null
    : Number(input.actionsLength);
  const gameDays = Number(input.gameDays) || 30;
  return {
    v: 1,
    userId: Number(input.userId),
    gameId: String(input.gameId),
    gameKind: kind,
    fillMode: input.fillMode === 'same_close' ? 'same_close' : 'next_open',
    gameDays,
    protocolVersion: input.protocolVersion || null,
    actionsLength: Number.isFinite(actionsLength) && actionsLength >= 0 ? actionsLength : null,
    ready: !!input.ready,
    savedAt: input.savedAt || new Date().toISOString(),
  };
}

export function saveResumeHint(input, storage = globalThis.localStorage) {
  const hint = normalizeResumeHint(input);
  if (!hint || !storage) return false;
  allowDraftFallback = true;
  try {
    storage.setItem(RESUME_HINT_KEY, JSON.stringify(hint));
    return true;
  } catch {
    return false;
  }
}

export function loadResumeHint(userId, storage = globalThis.localStorage) {
  if (!storage || userId == null) return null;
  try {
    const raw = storage.getItem(RESUME_HINT_KEY);
    if (!raw) return null;
    const hint = normalizeResumeHint(JSON.parse(raw));
    if (!hint || hint.userId !== Number(userId)) return null;
    return hint;
  } catch {
    return null;
  }
}

/** Clear the hint. With gameId, only if it matches (a different game stays). */
export function clearResumeHint(gameId, storage = globalThis.localStorage) {
  if (!storage) return false;
  try {
    if (gameId != null) {
      const raw = storage.getItem(RESUME_HINT_KEY);
      const cur = raw ? JSON.parse(raw) : null;
      if (cur && String(cur.gameId) !== String(gameId)) return false;
    }
    storage.removeItem(RESUME_HINT_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Server said there is no active game: drop the hint and don't resurrect a stale draft. */
export function markResumeHintStale(storage = globalThis.localStorage) {
  allowDraftFallback = false;
  return clearResumeHint(undefined, storage);
}

/** Day line for a hint. null actionsLength stays unknown (never invent a day). */
export function hintDayInfo(hint) {
  if (!hint || hint.actionsLength == null) return null;
  const total = Number(hint.gameDays) || 30;
  const n = Number(hint.actionsLength);
  if (!Number.isFinite(n) || n < 0) return null;
  const ready = !!hint.ready;
  return { day: ready ? total : Math.min(n + 1, total), total, ready };
}

/** Banner DTO shape (same fields paint() already understands). */
export function hintToActive(hint) {
  if (!hint) return null;
  return {
    gameId: hint.gameId,
    status: 'active',
    gameKind: hint.gameKind,
    fillMode: hint.fillMode,
    gameDays: hint.gameDays,
    protocolVersion: hint.protocolVersion,
  };
}
