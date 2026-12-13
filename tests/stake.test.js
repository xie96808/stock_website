import test from "node:test";
import assert from "node:assert/strict";
import {
  stakeSettlement,
  isValidStake,
  clampStake,
  STAKE_MIN,
  STAKE_MAX,
  INTRADAY_BASE_STAKE,
  INTRADAY_LEVERAGES,
  intradayStakeForLeverage,
  isValidIntradayStake,
  intradayLeverageOf,
} from "../shared/stake.js";

test("stake range", () => {
  assert.ok(isValidStake(STAKE_MIN) && isValidStake(STAKE_MAX));
  for (const bad of [9, 501, 10.5, "50", NaN, null, undefined]) assert.equal(isValidStake(bad), false);
  assert.equal(clampStake(5), 10);
  assert.equal(clampStake(999), 500);
  assert.equal(clampStake("abc"), 10);
});

test("settlement: fee only on positive profit, payout never negative", () => {
  assert.deepEqual(stakeSettlement(100, 200000), { stake: 100, profit: 20, fee: 2, payout: 118, net: 18 });
  assert.deepEqual(stakeSettlement(100, -300000), { stake: 100, profit: -30, fee: 0, payout: 70, net: -30 });
  assert.deepEqual(stakeSettlement(100, 0), { stake: 100, profit: 0, fee: 0, payout: 100, net: 0 });
  assert.deepEqual(stakeSettlement(200, -1_000_000), { stake: 200, profit: -200, fee: 0, payout: 0, net: -200 });
  // beyond −100% cannot go below zero (return is capped by the engine, but the maths must hold anyway)
  assert.equal(stakeSettlement(50, -2_000_000).payout, 0);
  // no cap on the upside: +300% on 200 coins
  assert.deepEqual(stakeSettlement(200, 3_000_000), { stake: 200, profit: 600, fee: 60, payout: 740, net: 540 });
  // fee floors, symmetric rounding of profit
  assert.equal(stakeSettlement(10, 150000).profit, 2); // 1.5 → 2
  assert.equal(stakeSettlement(10, -150000).profit, -2);
  assert.equal(stakeSettlement(10, 150000).fee, 0); // floor(0.2)
});

test("intraday stake is 200 times a fixed leverage, and day-K range is unchanged", () => {
  assert.deepEqual(INTRADAY_LEVERAGES.map((n) => intradayStakeForLeverage(n)), [1000, 2000, 4000, 10000, 20000]);
  assert.equal(INTRADAY_BASE_STAKE, 200);
  for (const n of [1000, 2000, 4000, 10000, 20000]) {
    assert.equal(isValidIntradayStake(n), true);
    assert.equal(intradayLeverageOf(n) * 200, n);
  }
  for (const bad of [10, 50, 200, 500, 3000, 1000.5, "1000"]) {
    assert.equal(isValidIntradayStake(bad), false);
  }
  assert.equal(intradayStakeForLeverage(7), null);
  assert.equal(isValidStake(1000), false);
  assert.equal(isValidStake(500), true);
  const five = stakeSettlement(1000, 50_000);
  assert.equal(five.profit, 50);
  assert.equal(five.fee, 5);
  assert.equal(five.payout, 1045);
});
