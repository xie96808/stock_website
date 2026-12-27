import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  contentHash,
  insertHashBeforeExt,
  isAlreadyHashedName,
  fingerprintRelease,
} from '../deploy/fingerprint-assets.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'deploy', 'fingerprint-assets.mjs');

function sha10(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 10);
}

test('contentHash / insertHashBeforeExt / isAlreadyHashedName helpers', () => {
  assert.equal(contentHash(Buffer.from('abc'), 10).length, 10);
  assert.equal(insertHashBeforeExt('foo.js', 'aabbccddee'), 'foo.aabbccddee.js');
  assert.equal(insertHashBeforeExt('foo.aabbccddee.js', 'ffff'), 'foo.aabbccddee.js');
  assert.ok(isAlreadyHashedName('bar.0123456789ab.css'));
  assert.ok(!isAlreadyHashedName('bar.css'));
});

test('fingerprint: stable hash, refs rewritten, no double-hash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-'));
  try {
    mkdirSync(join(dir, 'js'));
    mkdirSync(join(dir, 'css'));
    mkdirSync(join(dir, 'images'));

    const leafBody = 'export const X = 1;\n';
    const midBody = "import { X } from './leaf.js';\nexport const Y = X;\n";
    const entryBody =
      "import { Y } from './mid.js';\nnew URL('./leaf.js', import.meta.url);\n";
    const cssLeaf = 'body{color:red}\n';
    const cssMain = "@import url('leaf.css');\nhtml{margin:0}\n";

    writeFileSync(join(dir, 'js', 'leaf.js'), leafBody);
    writeFileSync(join(dir, 'js', 'mid.js'), midBody);
    writeFileSync(join(dir, 'js', 'entry.js'), entryBody);
    writeFileSync(join(dir, 'css', 'leaf.css'), cssLeaf);
    writeFileSync(join(dir, 'css', 'main.css'), cssMain);
    writeFileSync(join(dir, 'images', 'icon.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]));
    // Already-hashed asset must not be double-hashed
    const preHash = 'aabbccddee';
    writeFileSync(join(dir, 'js', `stable.${preHash}.js`), 'export const S = 1;\n');

    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html>
<link rel="stylesheet" href="css/main.css">
<link rel="icon" href="/images/icon.png?v=old">
<script type="module">
  import { Y } from './js/entry.js';
  import { S } from './js/stable.${preHash}.js';
</script>
`
    );

    const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);

    const jsNames = readdirSync(join(dir, 'js')).sort();
    assert.ok(!jsNames.includes('leaf.js'), 'unhashed leaf removed');
    assert.ok(!jsNames.includes('mid.js'));
    assert.ok(!jsNames.includes('entry.js'));
    assert.ok(jsNames.includes(`stable.${preHash}.js`), 'already-hashed kept');
    assert.equal(jsNames.filter((n) => n.startsWith('stable.')).length, 1);

    const leafHashed = jsNames.find((n) => n.startsWith('leaf.') && n.endsWith('.js'));
    const midHashed = jsNames.find((n) => n.startsWith('mid.') && n.endsWith('.js'));
    const entryHashed = jsNames.find((n) => n.startsWith('entry.') && n.endsWith('.js'));
    assert.ok(leafHashed && midHashed && entryHashed);

    // Leaf hash is content-only (no deps rewritten)
    assert.equal(leafHashed, `leaf.${sha10(leafBody)}.js`);

    const midText = readFileSync(join(dir, 'js', midHashed), 'utf8');
    assert.match(midText, new RegExp(`from '\\./${leafHashed.replace('.', '\\.')}'`));
    assert.equal(midHashed, `mid.${sha10(midText)}.js`);

    const entryText = readFileSync(join(dir, 'js', entryHashed), 'utf8');
    assert.match(entryText, new RegExp(`from '\\./${midHashed.replace('.', '\\.')}'`));
    assert.match(entryText, new RegExp(`new URL\\('\\./${leafHashed.replace('.', '\\.')}'`));

    const cssNames = readdirSync(join(dir, 'css')).sort();
    const cssLeafHashed = cssNames.find((n) => n.startsWith('leaf.') && n.endsWith('.css'));
    const cssMainHashed = cssNames.find((n) => n.startsWith('main.') && n.endsWith('.css'));
    assert.ok(cssLeafHashed && cssMainHashed);
    const cssMainText = readFileSync(join(dir, 'css', cssMainHashed), 'utf8');
    assert.match(cssMainText, new RegExp(cssLeafHashed.replace('.', '\\.')));

    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    assert.match(html, new RegExp(`href="css/${cssMainHashed.replace('.', '\\.')}"`));
    assert.match(html, new RegExp(`from '\\./js/${entryHashed.replace('.', '\\.')}'`));
    assert.match(html, new RegExp(`from '\\./js/stable\\.${preHash}\\.js'`));
    assert.ok(!html.includes('?v='), 'query bust stripped from rewritten refs');
    // image fingerprinted
    const imgNames = readdirSync(join(dir, 'images'));
    assert.equal(imgNames.length, 1);
    assert.match(imgNames[0], /^icon\.[a-f0-9]{10}\.png$/);
    assert.match(html, new RegExp(`/images/${imgNames[0].replace('.', '\\.')}`));
    assert.ok(existsSync(join(dir, 'index.html')), 'index.html not renamed');

    // Stable: re-run on a fresh twin tree yields same leaf hash
    const dir2 = mkdtempSync(join(tmpdir(), 'sw-fp2-'));
    try {
      mkdirSync(join(dir2, 'js'));
      writeFileSync(join(dir2, 'js', 'leaf.js'), leafBody);
      writeFileSync(join(dir2, 'index.html'), '<html></html>');
      const r2 = spawnSync(process.execPath, [SCRIPT, dir2], { encoding: 'utf8' });
      assert.equal(r2.status, 0, r2.stderr || r2.stdout);
      const again = readdirSync(join(dir2, 'js'))[0];
      assert.equal(again, leafHashed);
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprintRelease export: dep change busts parent filename', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp3-'));
  try {
    mkdirSync(join(dir, 'js'));
    writeFileSync(join(dir, 'js', 'a.js'), 'export const A = 1;\n');
    writeFileSync(join(dir, 'js', 'b.js'), "import { A } from './a.js';\nexport const B = A;\n");
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    fingerprintRelease(dir, { fingerprintImages: false });
    const firstB = readdirSync(join(dir, 'js')).find((n) => n.startsWith('b.'));
    // rebuild with changed leaf
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'js'), { recursive: true });
    writeFileSync(join(dir, 'js', 'a.js'), 'export const A = 2;\n');
    writeFileSync(join(dir, 'js', 'b.js'), "import { A } from './a.js';\nexport const B = A;\n");
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    fingerprintRelease(dir, { fingerprintImages: false });
    const secondB = readdirSync(join(dir, 'js')).find((n) => n.startsWith('b.'));
    assert.notEqual(firstB, secondB, 'parent hash must change when child content changes');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('fingerprint: cyclic ESM imports all get hashed filenames', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-cycle-'));
  try {
    mkdirSync(join(dir, 'js'));
    writeFileSync(
      join(dir, 'js', 'a.js'),
      "import { B } from './b.js';\nexport const A = B;\n"
    );
    writeFileSync(
      join(dir, 'js', 'b.js'),
      "import { A } from './a.js';\nexport const B = A;\n"
    );
    writeFileSync(
      join(dir, 'js', 'c.js'),
      "import { A } from './a.js';\nimport { B } from './b.js';\nexport const C = A || B;\n"
    );
    writeFileSync(join(dir, 'index.html'), '<html></html>');

    fingerprintRelease(dir, { fingerprintImages: false });

    const jsNames = readdirSync(join(dir, 'js')).sort();
    assert.ok(!jsNames.includes('a.js'));
    assert.ok(!jsNames.includes('b.js'));
    assert.ok(!jsNames.includes('c.js'));
    assert.equal(jsNames.length, 3);

    // Every local from/import() './….js|css' must include .<8-12hex>. fingerprint.
    const hashedLocalImportRe =
      /(?:from|import\()\s*['"](\.\/[^'"]+)['"]/g;
    const fingerprintSegRe = /\.[a-f0-9]{8,12}\.(?:js|mjs|css)$/i;

    for (const name of jsNames) {
      assert.match(name, /^[abc]\.[a-f0-9]{8,12}\.js$/);
      const body = readFileSync(join(dir, 'js', name), 'utf8');
      let m;
      while ((m = hashedLocalImportRe.exec(body)) !== null) {
        const spec = m[1];
        assert.match(
          spec,
          fingerprintSegRe,
          `${name} still has unhashed local import: ${spec}`
        );
      }
    }

    const aHashed = jsNames.find((n) => n.startsWith('a.'));
    const bHashed = jsNames.find((n) => n.startsWith('b.'));
    const cHashed = jsNames.find((n) => n.startsWith('c.'));
    const aText = readFileSync(join(dir, 'js', aHashed), 'utf8');
    const bText = readFileSync(join(dir, 'js', bHashed), 'utf8');
    const cText = readFileSync(join(dir, 'js', cHashed), 'utf8');
    assert.match(aText, new RegExp(`from '\\./${bHashed.replace(/\./g, '\\.')}'`));
    assert.match(bText, new RegExp(`from '\\./${aHashed.replace(/\./g, '\\.')}'`));
    assert.match(cText, new RegExp(`from '\\./${aHashed.replace(/\./g, '\\.')}'`));
    assert.match(cText, new RegExp(`from '\\./${bHashed.replace(/\./g, '\\.')}'`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprint: soft dynamic cycle still rewrites static imports (game→result)', () => {
  // Minimal repro of incident 2026-09-14: soft-cycle via dynamic import()
  // must not leave bare `from './result.js'` / `./jiu-coin.js` in game.js.
  // Full “never again” gate: see incident test below.
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-soft-cycle-'));
  try {
    mkdirSync(join(dir, 'js'));
    writeFileSync(
      join(dir, 'js', 'result.js'),
      "import { A } from './auth.js';\nexport function endGame() { return A; }\n"
    );
    writeFileSync(
      join(dir, 'js', 'jiu-coin.js'),
      "import { A } from './auth.js';\nexport const coin = A;\n"
    );
    writeFileSync(
      join(dir, 'js', 'auth.js'),
      "export const A = 1;\nexport function invalidate() { return import('./leaderboard.js'); }\n"
    );
    writeFileSync(
      join(dir, 'js', 'leaderboard.js'),
      "import { A } from './auth.js';\nexport function board() { return A; }\n"
    );
    writeFileSync(
      join(dir, 'js', 'game.js'),
      "import { endGame } from './result.js';\nimport { coin } from './jiu-coin.js';\nexport const g = endGame() + coin;\n"
    );
    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html><script type="module">import { g } from './js/game.js';</script>\n`
    );

    fingerprintRelease(dir, { fingerprintImages: false });

    const jsNames = readdirSync(join(dir, 'js'));
    assert.ok(!jsNames.includes('game.js'), 'game.js must be renamed');
    assert.ok(!jsNames.includes('result.js'));
    assert.ok(!jsNames.includes('jiu-coin.js'));
    const gameHashed = jsNames.find((n) => n.startsWith('game.') && n.endsWith('.js'));
    const resultHashed = jsNames.find((n) => n.startsWith('result.') && n.endsWith('.js'));
    const jiuHashed = jsNames.find((n) => n.startsWith('jiu-coin.') && n.endsWith('.js'));
    assert.ok(gameHashed && resultHashed && jiuHashed);
    const gameText = readFileSync(join(dir, 'js', gameHashed), 'utf8');
    assert.match(gameText, new RegExp(`from '\\./${resultHashed.replace(/\./g, '\\.')}'`));
    assert.match(gameText, new RegExp(`from '\\./${jiuHashed.replace(/\./g, '\\.')}'`));
    assert.ok(!gameText.includes("from './result.js'"), 'must not leave bare result.js');
    assert.ok(!gameText.includes("from './jiu-coin.js'"), 'must not leave bare jiu-coin.js');

    const authHashed = jsNames.find((n) => n.startsWith('auth.') && n.endsWith('.js'));
    const lbHashed = jsNames.find((n) => n.startsWith('leaderboard.') && n.endsWith('.js'));
    const authText = readFileSync(join(dir, 'js', authHashed), 'utf8');
    assert.match(
      authText,
      new RegExp(`import\\('\\./${lbHashed.replace(/\./g, '\\.')}'\\)`)
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprint: real package tree game.js has no bare ./result.js', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-real-'));
  try {
    mkdirSync(join(dir, 'js'));
    mkdirSync(join(dir, 'css'));
    mkdirSync(join(dir, 'shared'));
    const root = fileURLToPath(new URL('..', import.meta.url));
    for (const rel of [
      'js/game.js',
      'js/result.js',
      'js/jiu-coin.js',
      'js/auth.js',
      'js/auth-state.js',
      'js/state.js',
      'js/game-session.js',
      'js/game-sync.js',
      'js/utils.js',
      'js/kline-option.js',
      'js/screen-router.js',
      'js/puzzle-goals-copy.js',
      'js/cloud-draft.js',
      'js/leaderboard.js',
      'js/time.js',
      'js/analysis.js',
      'js/analysis-pure.js',
      'js/puzzle-settle-modal.js',
      'js/puzzle-debrief-copy.js',
      'js/puzzle-settle-copy.js',
      'js/result-share.js',
      'js/daily-challenge.js',
      'js/home-ia.js',
      'js/puzzle-chapter.js',
      'js/pack-store.js',
      'js/pack-url.js',
      'shared/engine.js',
      'shared/puzzleEngine.js',
      'shared/rules.js',
      'css/style.css',
      'css/base.css',
      'css/start.css',
      'css/game.css',
      'css/result.css',
      'css/academy.css',
      'css/hindsight.css',
      'css/fill-mode.css',
      'css/puzzle-chapter.css',
      'css/pvp.css',
    ]) {
      const src = join(root, rel);
      if (!existsSync(src)) continue;
      writeFileSync(join(dir, rel), readFileSync(src));
    }
    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html>
<link rel="stylesheet" href="css/style.css">
<script type="module">
  import { startGame } from './js/game.js';
  import { initAuth } from './js/auth.js';
</script>
`
    );
    fingerprintRelease(dir, { fingerprintImages: false });
    const jsNames = readdirSync(join(dir, 'js'));
    const gameHashed = jsNames.find((n) => /^game\.[a-f0-9]+\.js$/.test(n));
    assert.ok(gameHashed, 'fingerprinted game.js');
    const gameText = readFileSync(join(dir, 'js', gameHashed), 'utf8');
    assert.ok(!/from\s+['"]\.\/result\.js['"]/.test(gameText), 'no bare ./result.js');
    assert.ok(!/from\s+['"]\.\/jiu-coin\.js['"]/.test(gameText), 'no bare ./jiu-coin.js');
    assert.match(gameText, /from\s+['"]\.\/result\.[a-f0-9]+\.js['"]/);
    assert.match(gameText, /from\s+['"]\.\/jiu-coin\.[a-f0-9]+\.js['"]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('incident 2026-09-14: fingerprinted release must not keep bare local ESM/CSS imports', () => {
  // 事故 2026-09-14：Wave A R1 内容哈希上线后，成环/软成环 ESM 图里部分 import
  // 未被改写（尤其 game.*.js 仍含 from './result.js'、from './jiu-coin.js'），
  // 浏览器 404 → 整棵 type=module 启动中止 → 登录芯片消失、window.* 点击处理器
  // 未定义（按钮全死）。#106 用不动点指纹修复。本断言每次跑测强制：指纹后的
  // 发布树里不得再残留任何裸本地 .js/.mjs/.css 引用。
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-incident-20260914-'));
  try {
    mkdirSync(join(dir, 'js'), { recursive: true });
    mkdirSync(join(dir, 'css'), { recursive: true });
    mkdirSync(join(dir, 'shared'), { recursive: true });

    // Real package tree: full js/ + shared/*.js + css/ so game/auth/result
    // closure and index styles fingerprint as a real release (skip missing).
    function copyAssetTree(srcDir, destDir) {
      for (const name of readdirSync(srcDir)) {
        if (name === '.DS_Store') continue;
        const src = join(srcDir, name);
        const dest = join(destDir, name);
        if (statSync(src).isDirectory()) {
          mkdirSync(dest, { recursive: true });
          copyAssetTree(src, dest);
          continue;
        }
        if (!/\.(js|mjs|css)$/i.test(name)) continue;
        writeFileSync(dest, readFileSync(src));
      }
    }
    for (const sub of ['js', 'css']) {
      const srcDir = join(ROOT, sub);
      if (!existsSync(srcDir)) continue;
      copyAssetTree(srcDir, join(dir, sub));
    }
    const sharedDir = join(ROOT, 'shared');
    if (existsSync(sharedDir)) {
      for (const name of readdirSync(sharedDir)) {
        if (!/\.(js|mjs)$/i.test(name)) continue;
        writeFileSync(join(dir, 'shared', name), readFileSync(join(sharedDir, name)));
      }
    }

    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html>
<link rel="stylesheet" href="css/style.css">
<link rel="stylesheet" href="css/auth.css">
<link rel="stylesheet" href="css/jiu-coin.css">
<script type="module">
  import { startGame } from './js/game.js';
  import { initAuth } from './js/auth.js';
  import { initJiuCoin } from './js/jiu-coin.js';
  import { endGame } from './js/result.js';
  import { showPuzzleChapter } from './js/puzzle-chapter.js';
</script>
`
    );

    fingerprintRelease(dir, { fingerprintImages: false });

    function walkAssetAndHtmlFiles(rootDir, out = []) {
      for (const name of readdirSync(rootDir)) {
        if (name === '.DS_Store') continue;
        const p = join(rootDir, name);
        if (statSync(p).isDirectory()) {
          walkAssetAndHtmlFiles(p, out);
          continue;
        }
        if (/\.(js|mjs|css)$/i.test(name) || name === 'index.html') out.push(p);
      }
      return out;
    }

    function collectLocalJsCssSpecs(body, { html = false } = {}) {
      const specs = [];
      const push = (s) => {
        if (s) specs.push(s);
      };
      let m;
      const fromRe = /\bfrom\s*['"]([^'"]+)['"]/g;
      while ((m = fromRe.exec(body)) !== null) push(m[1]);
      const importCallRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      while ((m = importCallRe.exec(body)) !== null) push(m[1]);
      const sideImportRe = /\bimport\s*['"]([^'"]+)['"]/g;
      while ((m = sideImportRe.exec(body)) !== null) push(m[1]);
      const urlRe = /new\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g;
      while ((m = urlRe.exec(body)) !== null) push(m[1]);
      const atImportRe = /@import\s+(?:url\s*\(\s*)?['"]?([^'";\)]+)/g;
      while ((m = atImportRe.exec(body)) !== null) push(m[1].trim());
      if (html) {
        const hrefSrcRe = /\b(?:href|src)\s*=\s*['"]([^'"]+)['"]/gi;
        while ((m = hrefSrcRe.exec(body)) !== null) push(m[1]);
      }
      return specs;
    }

    function isLocalJsOrCssSpec(spec) {
      if (!spec) return false;
      if (/^(https?:|data:|blob:|\/\/)/i.test(spec)) return false;
      const pathPart = spec.split(/[?#]/)[0];
      // Relative or root-local only
      if (!(pathPart.startsWith('.') || pathPart.startsWith('/') || /^[\w.-]+\//.test(pathPart))) {
        return false;
      }
      return /\.(js|mjs|css)$/i.test(pathPart);
    }

    function isFingerprintedAssetSpec(spec) {
      const pathPart = spec.split(/[?#]/)[0];
      return isAlreadyHashedName(basename(pathPart));
    }

    const bareHits = [];
    for (const filePath of walkAssetAndHtmlFiles(dir)) {
      const rel = filePath.slice(dir.length + 1);
      const body = readFileSync(filePath, 'utf8');
      const html = basename(filePath) === 'index.html';
      for (const spec of collectLocalJsCssSpecs(body, { html })) {
        if (!isLocalJsOrCssSpec(spec)) continue;
        if (isFingerprintedAssetSpec(spec)) continue;
        bareHits.push(`${rel}: ${spec}`);
      }
    }

    assert.equal(
      bareHits.length,
      0,
      `bare local ESM/CSS refs remain after fingerprint (incident 2026-09-14):\n${bareHits.join('\n')}`
    );

    const jsNames = readdirSync(join(dir, 'js'));
    const gameHashed = jsNames.find((n) => /^game\.[a-f0-9]{8,12}\.js$/.test(n));
    assert.ok(gameHashed, 'hashed game.*.js must exist');
    const gameText = readFileSync(join(dir, 'js', gameHashed), 'utf8');
    for (const bare of [
      "from './result.js'",
      "from './jiu-coin.js'",
      "from './game-sync.js'",
      "from './daily-quiz.js'",
      "from './puzzle-chapter.js'",
    ]) {
      assert.ok(
        !gameText.includes(bare),
        `${gameHashed} must not contain production smoking-gun ${bare}`
      );
    }
    assert.match(gameText, /from\s+['"]\.\/result\.[a-f0-9]{8,12}\.js['"]/);
    assert.match(gameText, /from\s+['"]\.\/jiu-coin\.[a-f0-9]{8,12}\.js['"]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprint: assets/ images stay unhashed (JS string paths)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-assets-'));
  try {
    mkdirSync(join(dir, 'assets', 'pvp'), { recursive: true });
    mkdirSync(join(dir, 'images'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'pvp', 'btn-buy.png'), Buffer.from([1, 2, 3, 4]));
    writeFileSync(join(dir, 'assets', 'pvp', 'btn-sell.png'), Buffer.from([5, 6, 7, 8]));
    writeFileSync(join(dir, 'images', 'icon.png'), Buffer.from([9, 10, 11, 12]));
    writeFileSync(
      join(dir, 'index.html'),
      [
        '<img src="assets/pvp/btn-buy.png">',
        '<img src="/images/icon.png">',
        '<script type="module">',
        '  img.src = "assets/pvp/btn-sell.png";',
        '  img.src = "assets/pvp/btn-buy.png";',
        '</script>',
      ].join('\n')
    );
    const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const pvp = readdirSync(join(dir, 'assets', 'pvp')).sort();
    assert.deepEqual(pvp, ['btn-buy.png', 'btn-sell.png']);
    const imgs = readdirSync(join(dir, 'images'));
    assert.equal(imgs.length, 1);
    assert.match(imgs[0], /^icon\.[a-f0-9]{10}\.png$/);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    assert.match(html, /src="assets\/pvp\/btn-buy\.png"/);
    assert.match(html, new RegExp(`/images/${imgs[0].replace('.', '\\.')}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprint: avatar presets stay unhashed even when HTML references them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-fp-ava-'));
  try {
    mkdirSync(join(dir, 'images', 'avatars'), { recursive: true });
    writeFileSync(join(dir, 'images', 'avatars', '01.png'), 'png01');
    writeFileSync(join(dir, 'images', 'avatars', '02.png'), 'png02');
    writeFileSync(join(dir, 'images', 'logo.png'), 'logo');
    writeFileSync(join(dir, 'index.html'), '<img src="images/avatars/01.png"><img src="images/logo.png">');
    fingerprintRelease(dir, { fingerprintImages: true });
    assert.deepEqual(readdirSync(join(dir, 'images', 'avatars')).sort(), ['01.png', '02.png']);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    assert.match(html, /src="images\/avatars\/01\.png"/);
    assert.ok(readdirSync(join(dir, 'images')).some((n) => /^logo\.[a-f0-9]{10}\.png$/.test(n)), 'other images still hashed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mini-game art resolves shipped day/night images and retries a missing variant', async () => {
  const { mountMiniArt } = await import('../js/mini-games.js');
  const dir = mkdtempSync(join(tmpdir(), 'mini-art-'));
  try {
    mkdirSync(join(dir, 'images'));
    writeFileSync(join(dir, 'index.html'), readFileSync(join(ROOT, 'index.html')));
    const src = {};
    for (const level of [1, 2, 3]) {
      for (const theme of ['day', 'night']) {
        const name = 'mascot-l' + level + '-' + theme + '.jpg';
        writeFileSync(join(dir, 'images', name), readFileSync(join(ROOT, 'images', name)));
      }
    }
    fingerprintRelease(dir);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    for (const [, theme, level, url] of html.matchAll(/<img class="(day|night) mascot-l([123])" src="([^"]+)"/g)) {
      assert.match(url, /\.[a-f0-9]{10}\.jpg$/);
      assert.ok(existsSync(join(dir, url)));
      src[`.art img.mascot-l${level}.${theme}`] = { src: url };
    }
    assert.equal(Object.keys(src).length, 6);
    for (const mascot of [1, 2, 3]) {
      for (const theme of ['light', 'dark']) {
        const img = { dataset: { mascot }, parentElement: {} };
        mountMiniArt(img, { documentElement: { dataset: { theme } }, querySelector: key => src[key] });
        const first = img.src;
        assert.ok(first.includes('mascot-l' + mascot + (theme === 'dark' ? '-night.' : '-day.')));
        img.onerror();
        assert.notEqual(img.src, first);
        img.onerror();
        assert.equal(img.parentElement.hidden, true);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
