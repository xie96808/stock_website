import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../js/announcements.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/announcements.css', import.meta.url), 'utf8');

test('history list scrolls above the close button instead of under it', () => {
  assert.match(js, /class="announcements-scroll" id="announcementsScroll"/);
  const scroll = js.indexOf('id="announcementsScroll"');
  const list = js.indexOf('id="announcementsList"');
  const actions = js.indexOf('class="announcements-actions"');
  assert.ok(scroll < list && list < actions);
  assert.match(css, /\.announcements-scroll\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(css, /\.announcements-scroll\s*\{[^}]*overflow:\s*auto/);
  assert.match(css, /\.announcements-actions\s*\{[^}]*flex:\s*0 0 auto/);
  assert.doesNotMatch(css, /\.announcements-actions\s*\{[^}]*position:\s*(absolute|fixed|sticky)/);
});
