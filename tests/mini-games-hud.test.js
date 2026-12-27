import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stampHtml, dayHudHtml } from "../js/mini-day-hud.js";
import { CAPITAL } from "../shared/miniGames.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(new URL("../css/home-arcade.css", import.meta.url), "utf8");
const js = readFileSync(new URL("../js/mini-games.js", import.meta.url), "utf8");

test("stamp stacks glyphs and stays labeled for 第1幕 / 第10幕 / 收盘", () => {
  assert.match(stampHtml("第 1 幕"), /aria-label="第 1 幕"/);
  assert.equal((stampHtml("第 1 幕").match(/<span>/g) || []).length, 3);
  assert.match(stampHtml("第 1 幕"), /<span>第<\/span><span>1<\/span><span>幕<\/span>/);
  assert.match(stampHtml("第 10 幕"), /<span>第<\/span><span>10<\/span><span>幕<\/span>/);
  assert.match(stampHtml("收盘"), /<span>收<\/span><span>盘<\/span>/);
  assert.doesNotMatch(stampHtml("看盘识股"), /writing-mode/);
});

test("gameplay HUD keeps three cards, hides mood and job digits, and uses the orange cat", () => {
  const html = dayHudHtml({ wealth: CAPITAL + 12500, mood: 73, job: 40 });
  assert.match(html, /模拟资产/);
  assert.match(html, /1,012,500/);
  assert.match(html, /▲ \+12,500/);
  assert.match(html, /class="mg-delta rise"/);
  assert.match(html, /心态/);
  assert.match(html, /工作进度/);
  assert.equal((html.match(/mg-hud-cell/g) || []).length, 3);
  assert.match(html, /aria-valuenow="73"/);
  assert.match(html, /aria-valuenow="40"/);
  assert.match(html, /data-value="73"/);
  assert.match(html, /data-value="40"/);
  assert.match(html, /width:73%/);
  assert.match(html, /width:40%/);
  assert.match(html, /assets\/mini-games\/hud\/cat-head\.png/);
  assert.doesNotMatch(html, /mg-cat-svg/);
  assert.doesNotMatch(html, />73</);
  assert.doesNotMatch(html, />40%</);
  assert.doesNotMatch(html, /韭币/);
  assert.ok(existsSync(join(ROOT, "assets/mini-games/hud/cat-head.png")));
});

test("later turns keep wealth delta and still hide mood and job digits", () => {
  const mid = dayHudHtml(
    { wealth: CAPITAL - 8000, mood: 53, job: 62 },
    { wealth: CAPITAL, mood: 65, job: 40 },
  );
  assert.match(mid, /▼ -8,000/);
  assert.match(mid, /class="mg-delta fall"/);
  assert.doesNotMatch(mid, />53</);
  assert.doesNotMatch(mid, />62%</);
});

test("ending HUD prints signed P&L with A-share arrows and cat meters", () => {
  const up = dayHudHtml({ wealth: CAPITAL + 57850, mood: 80, job: 88 }, null, { ending: true });
  assert.match(up, /模拟盈亏/);
  assert.match(up, /▲/);
  assert.match(up, /\+57,850/);
  assert.match(up, /class="mg-num rise"/);
  assert.match(up, /aria-valuenow="88"/);
  assert.match(up, /aria-valuenow="80"/);

  const down = dayHudHtml({ wealth: CAPITAL - 12400, mood: 22, job: 18 }, null, { ending: true });
  assert.match(down, /▼/);
  assert.match(down, /-12,400/);
  assert.match(down, /class="mg-num fall"/);
  assert.match(down, /aria-valuenow="18"/);
});

test("CSS restores the three-card HUD and draws thick cat meters", () => {
  assert.match(css, /\.mg-hero b\.mg-stamp\s*\{[^}]*display:\s*inline-flex/);
  assert.match(css, /\.mg-hero b\.mg-stamp\s*\{[^}]*flex-direction:\s*column/);
  assert.match(css, /\.mg-hero b\.mg-stamp\s*\{[^}]*align-items:\s*center/);
  assert.match(css, /\.mg-hero b\.mg-stamp\s*\{[^}]*justify-content:\s*center/);
  assert.doesNotMatch(css, /\.mg-hero b\s*\{[^}]*writing-mode:\s*vertical-rl/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.mg-stats\.mg-hud\s*\{[^}]*grid-template-columns:\s*1\.28fr/);
  assert.match(css, /\.mg-meter-track\s*\{[^}]*height:\s*15px/);
  assert.match(css, /\.mg-meter-cat\s*\{[^}]*transition:\s*left/);
  assert.match(css, /\.mg-stats\.mg-hud \.mg-hud-cell \+ \.mg-hud-cell\s*\{[^}]*border-left:\s*0/);
  assert.match(css, /\.mg-meter-shell\s*\{[^}]*overflow:\s*visible/);
  assert.match(css, /\.mg-meter-shell\s*\{[^}]*flex:\s*none/);
  assert.match(css, /\.mg-stats\.mg-hud\s*\{[^}]*align-items:\s*stretch/);
  assert.match(js, /dayHudHtml/);
  assert.match(js, /stampHtml/);
});
