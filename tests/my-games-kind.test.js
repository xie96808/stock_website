// M-08: 「我的战绩」列表每条标出玩法（统计卡只算经典局）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gameKindLabel, reviewButtonCopy } from "../js/my-games.js";

test("each game kind has a label; unknown/legacy rows read as classic", () => {
  assert.equal(gameKindLabel("classic"), "经典练习");
  assert.equal(gameKindLabel("oneshot"), "一把梭");
  assert.equal(gameKindLabel("survival"), "生存模式");
  assert.equal(gameKindLabel("daily"), "今日挑战");
  assert.equal(gameKindLabel("puzzle"), "残局");
  assert.equal(gameKindLabel("stake"), "韭币局（日 K）");
  assert.equal(gameKindLabel(undefined), "经典练习");
});

test("list row meta renders the kind label before fill mode", () => {
  const src = readFileSync(new URL("../js/my-games.js", import.meta.url), "utf8");
  assert.match(src, /gameKindLabel\(g\.gameKind\)/);
  assert.match(src, /当日收盘/);
  assert.match(src, /次日开盘/);
});

test("review button: hidden when unsupported, priced when not owned, 重看 when owned", () => {
  assert.equal(reviewButtonCopy(undefined), null);
  assert.equal(reviewButtonCopy({ supported: false, owned: { route: false, hold: false } }), null);
  assert.deepEqual(reviewButtonCopy({ supported: true, owned: { route: false, hold: false } }), { label: "复盘 · 30 韭币", owned: false });
  assert.deepEqual(reviewButtonCopy({ supported: true, owned: { route: true, hold: false } }), { label: "重看复盘", owned: true });
  assert.deepEqual(reviewButtonCopy({ supported: true, owned: { route: true, hold: true } }), { label: "重看复盘 · 含死拿", owned: true });
});

test("archive rows escape names, distinguish paid, free-to-view and forfeited",async()=>{
  const {archiveRow} = await import("../js/my-games.js");
  const game = {gameId:"a",source:"intraday",gameKind:"intraday",stockName:"<b>",status:"settled",net:20};
  assert.match(archiveRow(game),/查看分时/);
  assert.match(archiveRow({...game,owned:true}),/重看复盘/);
  assert.doesNotMatch(archiveRow({...game,status:"forfeited"}),/data-open/);
  assert.match(archiveRow({...game,source:"pvp"}),/&lt;b&gt;/);
  assert.match(archiveRow({...game,source:"pvp",outcome:"win"}),/my-game-stamp/);
  assert.match(archiveRow({...game,source:"pvp",outcome:"win"}),/my-game-main/);
});

test("archive uses the project coin glyph for net, stake, payout and review price", async () => {
  const {archiveRow}=await import("../js/my-games.js");
  const row=archiveRow({source:"intraday",gameKind:"intraday",stake:{amount:500,payout:520},net:20});
  assert.equal((row.match(/data-coin-art=/g)||[]).length,3);
  assert.match(archiveRow({source:"day",gameKind:"classic",review:{supported:true}}),/data-coin-art=/);
});
