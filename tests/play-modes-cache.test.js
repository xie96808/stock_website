import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizePlayModesFeatures,
  serializePlayModesCache,
  parsePlayModesCache,
  readPlayModesCache,
  writePlayModesCache,
} from '../js/play-modes-cache.js';

test('only boolean flags are cached, and a bad payload reads as empty', () => {
  const features = normalizePlayModesFeatures({
    dailyChallenge: true,
    coinStake: false,
    oneshotMode: true,
    cost: 50,
    label: 'nope',
  });
  assert.deepEqual(features, { dailyChallenge: true, coinStake: false, oneshotMode: true });
  assert.equal(normalizePlayModesFeatures(null), null);
  assert.equal(normalizePlayModesFeatures({ cost: 20 }), null);
  const raw = serializePlayModesCache(features);
  assert.deepEqual(parsePlayModesCache(raw), features);
  assert.equal(parsePlayModesCache('{"v":2}'), null);
  assert.equal(parsePlayModesCache('nope'), null);
});

test('storage round trip', () => {
  const box = new Map();
  const storage = {
    getItem: (k) => (box.has(k) ? box.get(k) : null),
    setItem: (k, v) => { box.set(k, String(v)); },
  };
  assert.equal(readPlayModesCache(storage), null);
  assert.equal(writePlayModesCache({ survivalMode: true, puzzleChapter: false }, storage), true);
  assert.deepEqual(readPlayModesCache(storage), { survivalMode: true, puzzleChapter: false });
});

test('the sheet does not hide the mode list behind empty skeletons', () => {
  const src = readFileSync(new URL('../js/home-ia.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(src, /list\.hidden = false/);
  assert.doesNotMatch(src, /list\.hidden = !!isLoading/);
  assert.match(src, /readPlayModesCache/);
  assert.match(html, /id="playModesSkel"[^>]*hidden/);
  assert.match(html, /id="dailyChallengeCardState">全员同题 · 每天 1 次/);
});
