// Unadjusted December challenge set. Only the first 20 bars are exposed until the vote.
import fs from "node:fs";
import path from "node:path";
import { intradayDataDir } from "./intraday.js";

const featured = new Set(
  "电科网安 北特科技 国盾量子 芒果超媒 新易盛 中际旭创 东山精密 工业富联 天孚通信 深南电路 沪电股份 韦尔股份 山西汾酒 胜宏科技 华工科技 兆易创新 中芯国际 宁德时代 比亚迪 贵州茅台 寒武纪 东方财富 中兴通讯 中国卫星".split(
    " ",
  ),
);
const cutoffs = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
let bank;
export function buildBank(dir = intradayDataDir()) {
  const history = JSON.parse(fs.readFileSync(path.join(dir, "premarket.json"), "utf8"));
  const { names } = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
  const used = new Set(),
    groups = [];
  // Infer the common exchange calendar; never compare separate trading windows.
  const calendar = [...new Set(Object.values(history).flatMap((rows) => rows.map((row) => row[0])))].sort();
  const pools = cutoffs.map((date) => {
    const at = calendar.indexOf(date),
      days = calendar.slice(at - 19, at + 6);
    if (at < 19 || days.length !== 25) return [];
    const pool = [];
    for (const [code, rows] of Object.entries(history)) {
      const i = rows.findIndex((row) => row[0] === date);
      if (i < 19 || i + 5 >= rows.length || !names[code]) continue;
      const slice = rows.slice(i - 19, i + 6);
      if (
        !slice.every(
          ([d, o, c, h, l, v], j) =>
            d === days[j] &&
            [o, c, h, l, v].every(Number.isFinite) &&
            l > 0 &&
            v > 0 &&
            l <= Math.min(c, o) &&
            h >= Math.max(c, o),
        )
      )
        continue;
      const b = slice.map(([, o, c, h, l, v]) => [o / 100, c / 100, h / 100, l / 100, v]);
      const r = 100 * (b[24][1] / b[19][1] - 1);
      const dec = b.slice(19);
      const swing = Math.max(...dec.map((v) => v[2])) / Math.min(...dec.map((v) => v[3])) - 1;
      pool.push({ n: names[code], code, b, r, swing, featured: featured.has(names[code]) });
    }
    return pool.sort((a, b) => Number(b.featured) - Number(a.featured) || b.swing - a.swing);
  });
  // Interleave dates. Mix high range names with two different peers, not three
  // near-identical returns. Do not create "new" questions by reordering tickers.
  for (let i = 0; i < 96; i++) {
    const date = cutoffs[i % 4];
    const pool = pools[i % 4].filter((s) => !used.has(s.code));
    const pick = [pool[0]];
    if (!pick[0]) return [];
    for (const offset of [23, 61]) {
      const peer = pool.slice(offset).find((s) => pick.every((p) => Math.abs(s.r - p.r) >= 1));
      if (!peer) return [];
      pick.push(peer);
    }
    for (const item of pick) used.add(item.code);
    groups.push({
      date,
      end: calendar[calendar.indexOf(date) + 5],
      p: pick.map(({ n, code, b, r }) => ({ n, code, b, r })),
    });
  }
  return groups;
}
function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function deal(previous = []) {
  if (!bank?.length) bank = buildBank();
  if (bank.length !== 96) return null;
  return shuffle(bank.filter((q) => !previous.includes(q.p[0].code)))
    .slice(0, 5)
    .map((q) => ({ ...q, p: shuffle(q.p) }));
}
