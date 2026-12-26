import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { archiveHeroHtml, archiveHeroModel, archiveRow, archiveStamp, archiveTone } from "../js/my-games.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const myGames = readFileSync(new URL("../js/my-games.js", import.meta.url), "utf8");
const lobby = readFileSync(new URL("../js/pvp/lobby.js", import.meta.url), "utf8");
const profile = readFileSync(new URL("../js/pvp/profile-battle.js", import.meta.url), "utf8");
const router = readFileSync(new URL("../js/screen-router.js", import.meta.url), "utf8");

test("legacy PVP history entry points open the aggregated 我的战绩 archive", () => {
  assert.match(html, /showMyGames\(\{ tab: 'pvp', origin: 'pvp-lobby' \}\)|mod\.showPvpHistory/);
  assert.match(html, /window\.showPvpHistory/);
  assert.match(profile, /tab: "pvp"/);
  assert.match(profile, /origin: "pvp-lobby"/);
  assert.match(profile, /label\.textContent = "我的战绩"/);
  assert.doesNotMatch(html, /id="duelStats"/);
  assert.doesNotMatch(html, /id="pvpHistoryScreen"/);
  assert.match(lobby, /showMyGames\(\{ tab: "pvp", origin: "pvp-lobby" \}\)/);
  assert.doesNotMatch(lobby, /openLobbySheet\("duelStats"/);
  assert.match(router, /"pvp\/history": Route\.PVP_HISTORY/);
});

test("showMyGames accepts a tab and pvp origin so the 双人 archive can reopen", () => {
  assert.match(myGames, /export async function showMyGames\(\{ resume = false, tab: nextTab, origin \} = \{\}\)/);
  assert.match(myGames, /captureOrigin\("my-games", origin \? \{ force: true, origin \} : \{\}\)/);
  assert.match(myGames, /setRouteHash\(Route\.PVP_HISTORY\)/);
  assert.match(myGames, /fillDossier/);
  assert.match(myGames, /我的屏蔽/);
  assert.match(myGames, /wrap\.hidden = true/);
});

test("hero ledger prefers net coins, otherwise best return on coinless tabs", () => {
  const withNet = archiveHeroModel({ count: 10, wins: 6, net: 1280, best: 120000, average: 20000 }, "all");
  assert.equal(withNet.heroKind, "net");
  assert.equal(withNet.heroLabel, "净盈亏");
  const day = archiveHeroModel({ count: 4, wins: 3, net: null, best: 85000, average: 12000 }, "day");
  assert.equal(day.heroKind, "best");
  assert.equal(day.heroLabel, "最佳收益");
  const htmlHero = archiveHeroHtml({ count: 10, wins: 6, net: 1280 }, "all");
  assert.match(htmlHero, /ledger-hero/);
  assert.match(htmlHero, /ledger-ratio/);
  assert.match(htmlHero, /data-coin-art=/);
  assert.doesNotMatch(htmlHero, /净盈亏仅含对局结算/);
  assert.doesNotMatch(myGames, /双人按胜负，单人按盈利/);
});

test("match rows carry a stamp, tone stripe and inviting action", () => {
  const win = archiveRow({
    source: "pvp", gameId: "m1", gameKind: "daily", stockName: "对手甲",
    outcome: "win", net: 15, returnPpm: 82000, owned: false, starred: false,
  });
  assert.equal(archiveTone({ source: "pvp", outcome: "win" }), "win");
  assert.equal(archiveStamp({ source: "pvp", outcome: "loss" }), "负");
  assert.match(win, /is-win/);
  assert.match(win, /查看战报/);
  assert.match(win, /data-star/);
  const day = archiveRow({
    source: "day", gameId: "g1", gameKind: "classic", stockName: "贵州茅台",
    stockCode: "600519", fillMode: "next_open", returnPpm: -32000, tradeCount: 4,
  });
  assert.match(day, /is-loss/);
  assert.match(day, /600519/);
  assert.match(day, /经典练习/);
});
