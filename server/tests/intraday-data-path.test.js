import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { intradayDataDir, intradayPackagedDataDir } from "../src/lib/intraday.js";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const libDir = path.join(serverRoot, "src", "lib");

test("the packaged minute directory sits inside the API root", () => {
  const packaged = intradayPackagedDataDir();
  assert.equal(packaged, path.join(serverRoot, "data", "intraday"));
  // Three levels up from src/lib leaves the API directory. On the live host that
  // is /srv/stock-website/data/intraday, which is not deployed.
  const outsideApi = path.resolve(libDir, "../../../data/intraday");
  assert.notEqual(packaged, outsideApi);
});

test("a packaged index is the directory that is read; a missing package does not point there", () => {
  const packaged = intradayPackagedDataDir();
  const prev = process.env.INTRADAY_DATA_DIR;
  delete process.env.INTRADAY_DATA_DIR;
  fs.mkdirSync(packaged, { recursive: true });
  const marker = path.join(packaged, "index.json");
  const backup = fs.existsSync(marker) ? fs.readFileSync(marker) : null;
  try {
    fs.writeFileSync(marker, "{\"marker\":\"packaged\"}\n");
    assert.equal(intradayDataDir(), packaged);
    fs.rmSync(marker, { force: true });
    const fallback = intradayDataDir();
    assert.notEqual(fallback, packaged);
    assert.equal(fs.existsSync(path.join(fallback, "index.json")), true);
  } finally {
    if (backup == null) fs.rmSync(marker, { force: true });
    else fs.writeFileSync(marker, backup);
    if (prev == null) delete process.env.INTRADAY_DATA_DIR;
    else process.env.INTRADAY_DATA_DIR = prev;
  }
});
