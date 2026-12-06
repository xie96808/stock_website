import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeResumeHint,
  saveResumeHint,
  loadResumeHint,
  clearResumeHint,
  markResumeHintStale,
  draftFallbackAllowed,
  hintDayInfo,
  hintToActive,
} from '../js/resume-hint.js';

function mem() {
  const box = new Map();
  return {
    getItem: (k) => (box.has(k) ? box.get(k) : null),
    setItem: (k, v) => { box.set(k, String(v)); },
    removeItem: (k) => { box.delete(k); },
  };
}

test('hint keeps mode, fill and day, and refuses another user or a non-resumable kind', () => {
  const hint = normalizeResumeHint({
    userId: 7,
    gameId: 'g1',
    gameKind: 'classic',
    fillMode: 'next_open',
    gameDays: 30,
    actionsLength: 2,
    protocolVersion: 'event-v1',
  });
  assert.equal(hint.gameKind, 'classic');
  assert.equal(hint.fillMode, 'next_open');
  assert.deepEqual(hintDayInfo(hint), { day: 3, total: 30, ready: false });
  assert.equal(hintToActive(hint).gameId, 'g1');
  assert.equal(normalizeResumeHint({ userId: 7, gameId: 'g', gameKind: 'puzzle' }), null);
  assert.equal(normalizeResumeHint({ gameId: 'g' }), null);
  const ready = normalizeResumeHint({ userId: 1, gameId: 'g', actionsLength: 30, ready: true, gameDays: 30 });
  assert.deepEqual(hintDayInfo(ready), { day: 30, total: 30, ready: true });
  assert.equal(hintDayInfo(normalizeResumeHint({ userId: 1, gameId: 'g' })), null);
});

test('storage is per user; stale clear blocks the draft fallback until a new hint is saved', () => {
  const storage = mem();
  assert.equal(saveResumeHint({ userId: 3, gameId: 'a', gameKind: 'daily', actionsLength: 0 }, storage), true);
  assert.equal(loadResumeHint(3, storage).gameKind, 'daily');
  assert.equal(loadResumeHint(4, storage), null);
  assert.equal(clearResumeHint('other', storage), false);
  assert.ok(loadResumeHint(3, storage));
  markResumeHintStale(storage);
  assert.equal(draftFallbackAllowed(), false);
  assert.equal(loadResumeHint(3, storage), null);
  saveResumeHint({ userId: 3, gameId: 'b', gameKind: 'stake', fillMode: 'same_close', actionsLength: 1 }, storage);
  assert.equal(draftFallbackAllowed(), true);
  assert.equal(loadResumeHint(3, storage).fillMode, 'same_close');
  assert.deepEqual(hintDayInfo(loadResumeHint(3, storage)), { day: 2, total: 30, ready: false });
});
