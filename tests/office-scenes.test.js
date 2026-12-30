import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { awardPage, cartridgeList, trophy, sceneBar } from "../js/office-scenes.js";
import { MINI_COST } from "../shared/miniGames.js";

test("all awards reachable once, including the final short shelf", () => {
  const items = Array.from({ length: 41 }, (_, key) => ({
    key,
    group: key % 2 ? "habit" : "skill",
    claimed: key < 4,
    claimable: key === 39,
  }));
  const state = { items };
  const first = awardPage(state, "all", 0);
  assert.equal(first.count, 5);
  assert.equal(first.items[0].key, 39);
  const all = Array.from({ length: first.count }, (_, i) => awardPage(state, "all", i).items).flat();
  assert.equal(all.length, 41);
  assert.equal(new Set(all.map((x) => x.key)).size, 41);
  assert.equal(awardPage(state, "habit", 99).index, 2);
  assert.ok(awardPage(state, "skill", 0).items.every((i) => i.group === "skill"));
  assert.deepEqual(awardPage({ items: [] }, "all", 8), { items: [], index: 0, count: 1 });
});

test("machine shows only enabled cartridges, using the admission catalog", () => {
  assert.deepEqual(
    cartridgeList(false).map((x) => x.id),
    ["learn", "past"],
  );
  assert.deepEqual(
    cartridgeList(true).map((x) => x.cost),
    [MINI_COST.king, MINI_COST.day, undefined, undefined],
  );
});
test("hand-drawn sheets ship with valid sprite bounds and no unknown-key injection", () => {
  const src = readFileSync(new URL("../server/src/lib/achievements.js", import.meta.url), "utf8");
  const keys = Array.from(src.matchAll(/key: "([^"]+)", group:/g), (m) => m[1]);
  assert.ok(keys.length >= 41);
  assert.equal(new Set(keys.map((key) => trophy({ key }))).size, 25);
  for (const key of [...keys, "<img>", "constructor"]) {
    assert.doesNotMatch(trophy({ key }), /undefined|NaN|<img>/);
  }
  for (const file of ["streak", "cabinet", "arcade", "trophies"]) {
    assert.ok(existsSync(new URL("../assets/office/" + file + ".webp", import.meta.url)));
  }
});

test("office scenes keep stable close ids and use the wheel close control", () => {
  for (const id of ["streakCloseX", "achCloseX", "machineBack"]) {
    const html = sceneBar("标题", "heading", id);
    assert.ok(html.includes('id="' + id + '"'));
    assert.match(html, /class="office-cross"/);
    assert.match(html, /aria-label="关闭"/);
    assert.doesNotMatch(html, /返回工位|←/);
  }
  for (const file of ["office/headers.webp", "lucky-wheel/lw-close-default@2x.webp", "lucky-wheel/lw-close-press@2x.webp"]) {
    assert.ok(existsSync(new URL("../assets/" + file, import.meta.url)));
  }
});

test("invited PvP rooms dismiss the shop and daily challenge through their own close controls", () => {
  const notices = readFileSync(new URL("../js/pvp/notices.js", import.meta.url), "utf8");
  const selector = notices.match(/const close = el\.querySelector\('([^']+)'\);/)?.[1];
  assert.ok(selector);
  const parts = selector.split(",").map((part) => part.trim());
  for (const [file, id] of [["leek-shop.js", "leekShopCloseX"], ["daily-challenge.js", "dailyChallengeConfirmCloseX"]]) {
    const source = readFileSync(new URL("../js/" + file, import.meta.url), "utf8");
    assert.ok(source.includes('id="' + id + '"'));
    assert.ok(parts.includes("#" + id));
  }
});

test("office header sprite stays within the mobile download budget", () => {
  const file = new URL("../assets/office/headers.webp", import.meta.url);
  assert.ok(statSync(file).size <= 220 * 1024);
});
