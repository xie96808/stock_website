import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the API package ships data/intraday inside server/", { timeout: 120_000 }, () => {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  assert.match(sha, /^[0-9a-f]{40}$/);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "intraday-api-pkg-"));
  let archive;
  try {
    const stdout = execFileSync("bash", ["deploy/package-api-production.sh", sha], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, SKIP_NODE_MODULES: "1", OUTPUT_DIR: out },
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
    archive = stdout.split("\n").at(-1);
    const list = execFileSync("tar", ["-tzf", archive], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    assert.match(list, /(^|\n)\.?\/?server\/data\/intraday\/index\.json\n/);
    assert.match(list, /(^|\n)\.?\/?server\/data\/intraday\/b\/[^/\n]+\.json\n/);
    assert.ok(list.includes("server/data/intraday/premarket.json"));
    const indexRaw = execFileSync("tar", ["-xOzf", archive, "./server/data/intraday/index.json"], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    const index = JSON.parse(indexRaw);
    assert.equal(index.barCount, 238);
    assert.ok(Array.isArray(index.pool) && index.pool.length > 0);
    const sample = index.pool[0][0];
    assert.match(list, new RegExp(`(^|\\n)\\.?/?server/data/intraday/b/${sample}\\.json\\n`));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
