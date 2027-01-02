import test from "node:test";
import assert from "node:assert/strict";
import { minuteProfile, duelProfile } from "../js/settle-sheet.js";

const bars = [[100], [120], [110]];
test("分时用超额收益与单轮最优差价比较，零波动不虚构比例", () => {
  const trade = [
    { side: "buy", index: 0 },
    { side: "sell", index: 1 },
  ];
  assert.equal(minuteProfile(bars, 100, trade, 0.05).capture, 50);
  assert.equal(minuteProfile(bars, 100, trade, 0.1).name, "分时狙击手");
  assert.equal(minuteProfile([[100], [100]], 100, [], 0).capture, null);
  assert.equal(minuteProfile(bars, 100, [], 0).name, "底仓守门员");
  assert.equal(minuteProfile(bars, 100, trade, -0.05).name, "反向做 T 选手");
});
test("单人现金限制和分时对战借款规则分开计算", () => {
  const data = [[120], [150]];
  assert.equal(minuteProfile(data, 100, [], 0).capture, null);
  assert.equal(minuteProfile(data, 100, [{ index: 0 }], 0.15, true).capture, 100);
});
test("对战按各自成交记录和结算数据区分性格，不把缺失记录当作空仓", () => {
  const view = {
    mode: "intraday",
    market: { bars, prevCloseCents: 100 },
    me: { trades: [{ index: 0 }], alpha: 0.1 },
    opponent: { trades: [], alpha: 0 },
  };
  assert.equal(duelProfile(view, "me"), "分时狙击手");
  assert.equal(duelProfile(view, "opponent"), "底仓守门员");
  assert.equal(duelProfile({ mode: "intraday" }, "me"), "");
  assert.equal(duelProfile({ mode: "daily" }, "me"), "");
});

test("日 K 双方各自复用原有性格，缺少收盘记录不推断", () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({
    open: 100 + i,
    close: 100 + i,
    low: 99 + i,
    high: 101 + i,
    label: "d" + (i + 1),
  }));
  const resolvedActions = bars
    .slice(1)
    .map((_, i) => ({ round: i + 1, me: i === 0 ? "buy" : "hold", opponent: "hold" }));
  const view = { mode: "daily", market: { bars }, resolvedActions };
  assert.ok(duelProfile(view, "me"));
  assert.ok(duelProfile(view, "opponent"));
  assert.notEqual(duelProfile(view, "me"), duelProfile(view, "opponent"));
  assert.equal(duelProfile({ ...view, resolvedActions: resolvedActions.slice(1) }, "me"), "");
});
