import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("classic and intraday are full-width cards; the three side modes sit in 更多", () => {
  const html = read("../index.html");
  const css = read("../css/play-modes-sheet.css");
  const list = html.slice(html.indexOf('id="playModesList"'), html.indexOf('id="playModesFoot"'));
  const links = list.slice(list.indexOf('id="playModesLinks"'));
  for (const id of ["oneshotModeCard", "survivalModeCard", "puzzleChapterCard"]) {
    assert.equal(list.includes(`id="${id}"`), false, `${id} is not on the main sheet`);
  }
  for (const id of ["myGamesModeCard", "leaderboardModeCard"]) {
    assert.ok(links.includes(`id="${id}"`), `${id} sits in the link row`);
  }
  assert.ok(list.indexOf('id="dailyChallengeCard"') < list.indexOf('id="stakeModeCard"'));
  assert.ok(list.indexOf('id="stakeModeCard"') < list.indexOf('id="intradayModeCard"'));
  assert.ok(list.indexOf('id="intradayModeCard"') < list.indexOf('id="classicFoldToggle"'));
  assert.ok(list.indexOf('id="classicModeCard"') < list.indexOf('id="moreModesCard"'));
  assert.ok(list.indexOf('id="moreModesCard"') < list.indexOf('id="playModesLinks"'));
  assert.match(html, /id="intradayModeCard"[\s\S]*?lane-fold[\s\S]*?intraday-mode-cta">下注</);
  const more = html.slice(html.indexOf('id="moreModesSheet"'), html.indexOf('id="puzzleChapters"'));
  const puzzle = more.indexOf('id="puzzleChapterCard"');
  const oneshot = more.indexOf('id="oneshotModeCard"');
  const survival = more.indexOf('id="survivalModeCard"');
  assert.ok(puzzle >= 0 && puzzle < oneshot && oneshot < survival);
  assert.match(css, /\.pm-tiles:not\(:has\(> :not\(\[hidden\]\)\)\)/);
});

test("card markers other modules and tests rely on are untouched", () => {
  const html = read("../index.html");
  assert.match(html, /survival-mode-cta">开始</);
  assert.match(html, /oneshot-mode-cta">开始</);
  assert.match(html, /id="oneshotModeCard"[\s\S]*?lane-cost-n">30</);
});

test("tiles show only the mode name: the subtitle is hidden in the tile row", () => {
  assert.match(read("../css/play-modes-sheet.css"), /\.pm-tiles \.lane\.lane--compact \.copy \.lane-note \{ display: none; \}/);
});
