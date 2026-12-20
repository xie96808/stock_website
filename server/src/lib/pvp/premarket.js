import fs from "node:fs";
import path from "node:path";
import { readIntradayDay } from "../intraday.js";

const HISTORY_DAYS = 30;
let cache;

// Each row is [date, open, close, high, low, volume]. Keep dates and codes
// server-side. Only select sessions with 30 earlier bars and a full prior day.
export function researchPool(dir) {
  if (cache?.dir === dir) return cache;
  const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
  const history = JSON.parse(fs.readFileSync(path.join(dir, "premarket.json"), "utf8"));
  const available = new Set(index.pool.map(([code, day]) => code + ":" + day));
  const pool = index.pool.filter(([code, day, prev]) => {
    const rows = history[code];
    const i = rows?.findIndex(r => r[0] === day) ?? -1;
    return i >= HISTORY_DAYS && rows[i - 1][2] === prev && available.has(code + ":" + rows[i - 1][0]);
  });
  cache = { dir, history, index: { ...index, pool } };
  return cache;
}

export function researchFor(pack, code, date, prevCloseCents) {
  const rows = pack.history[code];
  const end = rows?.findIndex(row => row[0] === date) ?? -1;
  if (end < HISTORY_DAYS) return null;
  const daily = rows.slice(end - HISTORY_DAYS, end);
  if (!daily.every(([d,o,c,h,l,v], i) => d < date && (!i || daily[i-1][0] < d)
    && [o,c,h,l,v].every(Number.isSafeInteger) && l > 0 && l <= Math.min(o,c)
    && h >= Math.max(o,c) && v >= 0)) return null;
  const [yesterday,,close] = daily.at(-1);
  const prior = readIntradayDay(pack.dir, code, yesterday);
  if (!prior || close !== prevCloseCents || prior.prev !== daily.at(-2)[2]
    || prior.bars.at(-1)[0] !== close) return null;
  const minutes = prior.bars.map(row => row[0]);
  if (!minutes.every(v => Number.isSafeInteger(v) && v > 0)) return null;
  return { daily: daily.map(row => row.slice(1,6)), minutes };
}
