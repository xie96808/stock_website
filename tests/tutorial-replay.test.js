import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldOfferTutorial, tutorialReplayPlan } from '../js/tutorial.js';

test('a guest can see the classic tutorial; resume stays quiet unless they asked', () => {
  const guest = { status: 'guest', hasUser: true, done: false, gameKind: 'classic', isResume: false, force: false };
  assert.equal(shouldOfferTutorial(guest), true);
  assert.equal(shouldOfferTutorial({ ...guest, isResume: true }), false);
  assert.equal(shouldOfferTutorial({ ...guest, isResume: true, force: true }), true);
  assert.equal(shouldOfferTutorial({ ...guest, status: 'authenticated' }), true);
  assert.equal(shouldOfferTutorial({ ...guest, status: 'anonymous', hasUser: false }), false);
  assert.equal(shouldOfferTutorial({ ...guest, status: 'anonymous', hasUser: false, force: true }), true);
  assert.equal(shouldOfferTutorial({ ...guest, done: true }), false);
  assert.equal(shouldOfferTutorial({ ...guest, done: true, force: true }), true);
  assert.equal(shouldOfferTutorial({ ...guest, gameKind: 'stake' }), false);
  assert.equal(shouldOfferTutorial({ ...guest, gameKind: 'stake', force: true }), true);
});

test('replay plays now, or continues the current game, or opens a free practice round', () => {
  assert.equal(tutorialReplayPlan({ inGame: true, canResume: true }), 'now');
  assert.equal(tutorialReplayPlan({ inGame: false, canResume: true }), 'resume');
  assert.equal(tutorialReplayPlan({ inGame: false, canResume: false }), 'practice');
});

test('看图识形 candles are enlarged inside the question frame only', () => {
  const css = readFileSync(new URL('../css/academy.css', import.meta.url), 'utf8');
  const start = css.indexOf('.quiz-pattern-display {');
  const block = css.slice(start, start + 1600);
  assert.match(block, /min-height:\s*240px/);
  assert.match(block, /align-items:\s*center/);
  assert.match(block, /\.quiz-pattern-display \.ck\s*\{[^}]*zoom:\s*1\.65/);
  assert.match(block, /#c8102e/);
  assert.match(block, /opacity:\s*0\.82 !important/);
});

test('the old “next new game” toast is gone, and replay does not clear the flag before the overlay starts', () => {
  const src = readFileSync(new URL('../js/tutorial.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /下次「开一局」/);
  assert.match(src, /接着这局看新手教程/);
  assert.match(src, /不扣韭币/);
  assert.match(src, /practiceOnly: true/);
  const offer = src.slice(src.indexOf('export function maybeOfferClassicTutorial'), src.indexOf('export function startTutorial'));
  assert.match(offer, /if \(started && force\) consumeForceFlag\(\)/);
  assert.doesNotMatch(offer, /consumeForce\(\)/);
});
