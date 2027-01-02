import test from "node:test";
import assert from "node:assert/strict";
import { duelBalance, soloTradeState, rollReturn } from "../js/trade-focus.js";
import { applyTrade } from "../shared/intraday.js";

test("对抗条按界面显示精度比较，同分居中，数据缺失不判胜负", () => {
  assert.equal(duelBalance(1.001, 1.004).split, 50);
  assert.equal(duelBalance(1.005, 1).gap, 0);
  assert.equal(duelBalance(null, 0), null);
  assert.equal(duelBalance(0, NaN), null);
});
test("对抗条比较负收益，双方互换时位置镜像，大幅领先仍保留双方颜色", () => {
  const lead = duelBalance(-1, -2.2);
  assert.equal(lead.label, "我领先 1.20 个百分点");
  assert.ok(lead.split > 50);
  assert.equal(lead.split + duelBalance(-2.2, -1).split, 100);
  assert.ok(duelBalance(120, 0).split <= 90);
  assert.ok(duelBalance(-120, 0).split >= 10);
});
test("单人分时按钮状态与成交规则一致，不套用对战的透支规则", () => {
  for (const shares of [0, 1, 2])
    for (const cashCents of [0, 99, 100, 101]) {
      const pos = { shares, cashCents, trades: [] };
      const flags = soloTradeState(shares, cashCents, 100);
      for (const side of ["buy", "sell"]) {
        assert.equal(flags[side], applyTrade(pos, { side, priceCents: 100, index: 0 }).ok);
      }
    }
});
test("隐藏的收益栏直接更新，收益不变不重复触发动效", () => {
  const el = {
    dataset: {},
    setAttribute() {},
    getClientRects() {
      return [];
    },
  };
  rollReturn(el, -1);
  assert.equal(el.textContent, "-1.00%");
  assert.equal(el.dataset.tone, "down");
  el.getClientRects = () => assert.fail("duplicate render");
  rollReturn(el, -1);
});
