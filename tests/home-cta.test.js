import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homePrimaryCta, resumeMetaText } from '../js/resume-meta.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const arcade = readFileSync(new URL('../js/home-arcade.js', import.meta.url), 'utf8');

test('in-progress CTA uses the game line, not the stake default', () => {
  const meta = resumeMetaText(
    { gameKind: 'classic', fillMode: 'next_open' },
    { day: 3, total: 30, ready: false },
  );
  assert.equal(meta, '经典练习 · 次日开盘 · 第 3/30 天');
  const cta = homePrimaryCta({ resume: true, meta, guest: { title: '注册继续玩', sub: '战绩保留' }, stake: true });
  assert.equal(cta.title, '继续对局');
  assert.equal(cta.sub, meta);
  assert.equal(cta.html, false);
});

test('resume subtitle falls back when the day is still unknown', () => {
  const cta = homePrimaryCta({ resume: true, meta: '   ', stake: true });
  assert.equal(cta.title, '继续对局');
  assert.equal(cta.sub, '从上次进度接着打');
});

test('guest and stake copy stay on the idle button', () => {
  const guest = homePrimaryCta({
    resume: false,
    guest: { title: '注册继续玩', sub: '战绩保留 · 另领 500 韭币' },
    stake: true,
  });
  assert.equal(guest.title, '注册继续玩');
  assert.match(guest.sub, /500/);
  const stake = homePrimaryCta({ resume: false, stake: true });
  assert.equal(stake.title, '开一局');
  assert.match(stake.sub, /韭币局/);
  const classic = homePrimaryCta({ resume: false, stake: false });
  assert.equal(classic.html, true);
  assert.equal(classic.title, '开一局');
});

test('home wires the pure copy and the asset card ships its decorative numbers in HTML', () => {
  assert.match(arcade, /homePrimaryCta\(/);
  assert.doesNotMatch(arcade, /sub\.hidden = !!resume/);
  for (const n of ['3,586,742.63', '+1,046,318.54', '+266,027.91', '+8.01%', '3,214,906.18', '371,836.45', '352,617.08']) {
    assert.ok(html.includes(n), n);
  }
  assert.doesNotMatch(html, /rel="preload" href="js\/vendor\/echarts\.min\.js"/);
  assert.match(html, /rel="preload" href="css\/home-arcade\.css" as="style"/);
});
