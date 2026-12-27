import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fingerprintRelease } from "../deploy/fingerprint-assets.mjs";
import { beginDay, pathCount, act, publicDay } from "../server/src/lib/miniDay.js";
import { stocks, profiles } from "../shared/miniGames.js";
import {
  ENDING_ART_DIR,
  ENDING_ART_FILES,
  SCENE_ART_DIR,
  SCENE_ART_FILES,
  endingArtSrc,
  resolveDayScene,
} from "../js/mini-day-art.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function normalizeDesc(actIndex, desc) {
  if (actIndex === 8) return desc.replace(/账面浮动\s*[+\-−]?[\d,]+/, "账面浮动 N");
  return desc;
}

function collectScenarioTexts() {
  const seen = new Map();
  function walk(d) {
    if (d.i === 10) return;
    const pub = publicDay(d, { includeTape: false });
    const key = d.i + "\0" + normalizeDesc(d.i, pub.desc);
    if (!seen.has(key)) seen.set(key, { act: d.i + 1, desc: pub.desc, stock: d.stock });
    for (let n = 0; n < 3; n++) {
      const next = { ...d, notes: d.notes.slice() };
      act(next, n);
      walk(next);
    }
  }
  for (let s = 0; s < stocks.length; s++) {
    for (let path = 0; path < pathCount; path++) walk(beginDay(s, path));
  }
  return [...seen.values()];
}

test("all 12 ending gallery illustrations exist under assets/mini-games/endings", () => {
  assert.equal(ENDING_ART_FILES.length, 12);
  for (let i = 0; i < 12; i++) {
    const src = endingArtSrc(i);
    assert.equal(src, ENDING_ART_DIR + ENDING_ART_FILES[i]);
    assert.ok(existsSync(join(ROOT, src)), src + " missing");
    assert.match(ENDING_ART_FILES[i], new RegExp("^ending-" + String(i).padStart(2, "0") + "-"));
  }
  const onDisk = readdirSync(join(ROOT, "assets/mini-games/endings")).filter((n) => n.endsWith(".jpg"));
  assert.equal(onDisk.length, 12);
});

test("all 40 scene illustrations exist under assets/mini-games/scenes", () => {
  assert.equal(SCENE_ART_FILES.length, 40);
  for (const file of SCENE_ART_FILES) {
    assert.ok(existsSync(join(ROOT, SCENE_ART_DIR + file)), file + " missing");
  }
  const onDisk = readdirSync(join(ROOT, "assets/mini-games/scenes")).filter((n) => n.endsWith(".jpg"));
  assert.equal(onDisk.length, 40);
});

test("every distinct 股神的一天 scenario text resolves to a shipped scene file", () => {
  const rows = collectScenarioTexts();
  assert.equal(rows.length, 168, "expected 168 distinct scenario texts, got " + rows.length);
  const used = new Set();
  for (const row of rows) {
    const src = resolveDayScene(row.act, row.desc);
    assert.ok(src, `no scene for act ${row.act}: ${row.desc}`);
    assert.ok(src.startsWith(SCENE_ART_DIR), src);
    assert.ok(existsSync(join(ROOT, src)), src + " missing for: " + row.desc);
    used.add(src.slice(SCENE_ART_DIR.length));
  }
  for (const file of SCENE_ART_FILES) {
    if (file === "scene-07-mood-laowang.jpg") continue;
    assert.ok(used.has(file), "scene file never resolved: " + file);
  }
  assert.ok(existsSync(join(ROOT, SCENE_ART_DIR + "scene-07-mood-laowang.jpg")));
});

test("act 1 and act 4 match the chosen stock, including 南山酒业新品提价", () => {
  const act1 = publicDay(beginDay(4, 0));
  assert.match(act1.desc, /南山酒业今天有场「新品提价」/);
  assert.match(act1.desc, /下周计划/);
  assert.equal(resolveDayScene(1, act1.desc), SCENE_ART_DIR + "scene-01-4-nanshan.jpg");

  for (let s = 0; s < stocks.length; s++) {
    const d = beginDay(s, 0);
    assert.equal(
      resolveDayScene(1, publicDay(d).desc),
      SCENE_ART_DIR + SCENE_ART_FILES[profiles[s][3]],
    );
    d.i = 3;
    const shock = publicDay(d).desc;
    assert.equal(resolveDayScene(4, shock), SCENE_ART_DIR + [
      "scene-04-0-maopajia.jpg",
      "scene-04-1-tuoche.jpg",
      "scene-04-2-laotu.jpg",
      "scene-04-3-buhege-zhang.jpg",
      "scene-04-4-qingkucun.jpg",
      "scene-04-5-gangkou-dawu.jpg",
    ][profiles[s][3]]);
    d.fresh = 100;
    assert.equal(resolveDayScene(4, publicDay(d).desc), resolveDayScene(4, shock));
  }
});

test("act 7 matches stock update and nap/checked/laowang mood", () => {
  const files = [
    "scene-07-0-maozhua.jpg",
    "scene-07-1-changfeng.jpg",
    "scene-07-2-yunshang.jpg",
    "scene-07-3-xinghe.jpg",
    "scene-07-4-nanshan.jpg",
    "scene-07-5-shenlan.jpg",
  ];
  for (let s = 0; s < stocks.length; s++) {
    const d = beginDay(s, 0);
    d.i = 6;
    const base = publicDay(d).desc;
    assert.match(base, /老王又开始刷屏/);
    assert.equal(resolveDayScene(7, base), SCENE_ART_DIR + files[profiles[s][3]]);

    d.nap = true;
    const nap = publicDay(d).desc;
    assert.match(nap, /你刚睡醒/);
    assert.equal(resolveDayScene(7, nap), SCENE_ART_DIR + "scene-07-mood-nap.jpg");

    d.nap = false;
    d.checked = true;
    const checked = publicDay(d).desc;
    assert.match(checked, /线索对上了/);
    assert.equal(resolveDayScene(7, checked), SCENE_ART_DIR + "scene-07-mood-checked.jpg");
  }
});

test("acts 2/3/5/6/8/9/10 resolve by branch text", () => {
  assert.equal(
    resolveDayScene(2, "老王瞄到了成交提示：「老师，下一步怎么说？」"),
    SCENE_ART_DIR + "scene-02-a-chengjiao-tishi.jpg",
  );
  assert.equal(
    resolveDayScene(2, "老王看见你安静地打字：「今天连盘都不看了？」"),
    SCENE_ART_DIR + "scene-02-b-anjing-dazi.jpg",
  );
  assert.equal(
    resolveDayScene(3, "老板翻到了你的风险分析页，问你举个例子。"),
    SCENE_ART_DIR + "scene-03-a-fengxian-fenxi.jpg",
  );
  assert.equal(
    resolveDayScene(3, "投屏已经亮了，空白的周报格外刺眼。"),
    SCENE_ART_DIR + "scene-03-b-kongbai-zhoubao.jpg",
  );
  assert.equal(
    resolveDayScene(5, "你刚看完原片，老王打来电话想确认细节。"),
    SCENE_ART_DIR + "scene-05-a-yuanpian-dianhua.jpg",
  );
  assert.equal(
    resolveDayScene(5, "老王问你还记不记得早上的约定。"),
    SCENE_ART_DIR + "scene-05-b-zaoshang-yueding.jpg",
  );
  assert.equal(
    resolveDayScene(5, "老王听了半天小道消息，来找你拿主意。"),
    SCENE_ART_DIR + "scene-05-c-xiaodao-xiaoxi.jpg",
  );
  assert.equal(
    resolveDayScene(6, "老王拎着两份盒饭过来了，问你晚上打算吃什么。"),
    SCENE_ART_DIR + "scene-06-a-liangfen-hefan.jpg",
  );
  assert.equal(
    resolveDayScene(6, "午饭桌上所有人都在等你讲那张截图。"),
    SCENE_ART_DIR + "scene-06-b-wufan-jietu.jpg",
  );
  assert.equal(
    resolveDayScene(6, "食堂只剩最后一个鸡腿，隔壁工位也在排队。"),
    SCENE_ART_DIR + "scene-06-c-zuihou-jitui.jpg",
  );
  assert.equal(
    resolveDayScene(8, "老板指着你的屏幕：「早会那张图，后来怎么走的？」"),
    SCENE_ART_DIR + "scene-08-a-zaohui-natu.jpg",
  );
  assert.equal(
    resolveDayScene(8, "客户临时想听你亲自讲两句。"),
    SCENE_ART_DIR + "scene-08-b-kehu-jiangjie.jpg",
  );
  assert.equal(
    resolveDayScene(8, "你还没来得及切回表格，老板就来了。"),
    SCENE_ART_DIR + "scene-08-c-laoban-beihou.jpg",
  );
  assert.equal(resolveDayScene(9, "你还没下单。"), SCENE_ART_DIR + "scene-09-a-hai-mei-xiadan.jpg");
  assert.equal(
    resolveDayScene(9, "持仓空了，老王问会不会后悔。"),
    SCENE_ART_DIR + "scene-09-b-chicang-kong.jpg",
  );
  assert.equal(
    resolveDayScene(9, "账面浮动 12,345 元。老王问你还动不动。"),
    SCENE_ART_DIR + "scene-09-c-fudong-yingkui.jpg",
  );
  assert.equal(
    resolveDayScene(9, "账面浮动 -8,000 元。老王问你还动不动。"),
    SCENE_ART_DIR + "scene-09-c-fudong-yingkui.jpg",
  );
  assert.equal(
    resolveDayScene(10, "答应给老王的成绩单该交了。"),
    SCENE_ART_DIR + "scene-10-a-chengjidan.jpg",
  );
  assert.equal(
    resolveDayScene(10, "网管刚修好电脑，打印机却吐出一封辞职信。"),
    SCENE_ART_DIR + "scene-10-b-wangguan-cizhixin.jpg",
  );
  assert.equal(
    resolveDayScene(10, "人事问你为什么打印机里有封辞职信。"),
    SCENE_ART_DIR + "scene-10-c-renshi-cizhixin.jpg",
  );
});

test("release fingerprint keeps assets/mini-games filenames unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-art-release-"));
  try {
    mkdirSync(join(dir, "assets"), { recursive: true });
    cpSync(join(ROOT, "assets/mini-games"), join(dir, "assets/mini-games"), { recursive: true });
    mkdirSync(join(dir, "images"));
    const htmlImg = "images/logo.jpg";
    cpSync(join(ROOT, "assets/mini-games/endings", ENDING_ART_FILES[0]), join(dir, htmlImg));
    const endingSrc = ENDING_ART_DIR + ENDING_ART_FILES[0];
    const sceneSrc = SCENE_ART_DIR + "scene-01-4-nanshan.jpg";
    writeFileSync(join(dir, "index.html"), `<img src="${htmlImg}"><img src="${endingSrc}"><img src="${sceneSrc}">`);
    fingerprintRelease(dir, { fingerprintImages: true });
    assert.deepEqual(
      readdirSync(join(dir, "assets/mini-games/endings")).sort(),
      [...ENDING_ART_FILES].sort(),
    );
    assert.deepEqual(
      readdirSync(join(dir, "assets/mini-games/scenes")).sort(),
      [...SCENE_ART_FILES].sort(),
    );
    const html = readFileSync(join(dir, "index.html"), "utf8");
    assert.match(html, /src="images\/logo\.[a-f0-9]{10}\.jpg"/);
    assert.match(html, new RegExp(`src="${endingSrc}"`));
    assert.match(html, new RegExp(`src="${sceneSrc}"`));
    assert.ok(existsSync(join(dir, endingSrc)));
    assert.ok(existsSync(join(dir, sceneSrc)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("package-production.sh copies assets/ into the release tree", () => {
  const sh = readFileSync(join(ROOT, "deploy/package-production.sh"), "utf8");
  const m = sh.match(/for path in ([^;]+); do/);
  assert.ok(m, "package-production.sh path list not found");
  assert.ok(m[1].trim().split(/\s+/).includes("assets"));
});
