import { INTRADAY_TIMES, formatReturnPct } from "../../shared/intraday.js";
import { replayIntradayPosition } from "../../shared/pvpIntraday.js";
import { vwapApprox } from "../intraday-indicators.js";

const price = cents => (cents / 100).toFixed(2);
const points = n => Math.abs(n) < 0.005 && n !== 0 ? "不足 0.01" : Math.abs(n).toFixed(2);

// A fill at minute i affects exposure from i to i+1. Collapse same-minute
// orders before attributing each interval, using both seats' opening assets.
export function exposureSegments(bars, prev, mine, theirs) {
  const changes = new Map();
  for (const [seat, trades] of [mine, theirs].entries()) {
    for (const {index, side} of trades) {
      if (!changes.has(index)) changes.set(index, [0, 0]);
      changes.get(index)[seat] += side === "buy" ? 1 : -1;
    }
  }
  const segments = [];
  let start = 0, me = 1, opp = 1;
  function finish(end) {
    if (end <= start || me === opp) return;
    const delta = bars[end][0] - bars[start][0];
    segments.push({start, end, me, opp, pp: 100 * (me - opp) * delta / (2 * prev)});
  }
  for (const i of [...changes.keys()].sort((a,b) => a - b)) {
    const [a,b] = changes.get(i);
    if (!a && !b) continue;
    finish(i);
    start = i;
    me += a;
    opp += b;
  }
  finish(bars.length - 1);
  return segments;
}

export function technicalReview(view) {
  const { bars, prevCloseCents: prev } = view?.market || {};
  if (view?.terminal?.reason === "forfeit") return [["提前结束", "认输后未参与的行情不计入交易分析。"]];
  if (!bars?.length || !Number.isInteger(prev) || prev <= 0) return [];
  const [me, opp] = [view.me, view.opponent].map(seat =>
    replayIntradayPosition(prev, bars, seat?.trades || []));
  const segments = exposureSegments(bars, prev, me.trades, opp.trades);
  const rows = [];
  // Show the biggest contributor in the direction of the final gap, not
  // a profitable swing that was outweighed by later losses (or vice versa).
  const direction = Math.sign(me.returnPpm - opp.returnPpm);
  const key = segments.filter(s => !direction || Math.sign(s.pp) === direction)
    .sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp))[0];
  if (key?.pp) {
    const {start, end, pp} = key;
    rows.push([direction > 0 ? "拉开优势" : direction < 0 ? "失分时段" : "关键波动",
      `${INTRADAY_TIMES[start]}–${INTRADAY_TIMES[end]}，股价从 ${price(bars[start][0])} 到 ${price(bars[end][0])} 元。你持有 ${key.me} 份，对手 ${key.opp} 份，这段使你的相对收益${pp > 0 ? "增加" : "减少"} ${points(pp)} 个百分点。`]);
  } else {
    rows.push(["仓位差", segments.length ? "双方仓位不同的时段，首尾价格均相同，仓位差没有带来净收益差。" :
      "双方在每段价格变动中持仓相同，没有产生仓位收益差。"]);
  }
  const closes = bars.map(b => b[0]);
  const vol = bars.map(b => b[1]);
  const avg = vwapApprox(closes, vol);
  const i = key?.start ?? me.trades[0]?.index ?? opp.trades[0]?.index ?? bars.length - 1;
  const action = (seat, who) => {
    const trades = seat.trades.filter(t => t.index === i);
    const net = trades.reduce((n,t) => n + (t.side === "buy" ? 1 : -1), 0);
    return net ? who + (net > 0 ? "加仓" : "减仓") : "";
  };
  const moves = [action(me,"你"), action(opp,"对手")].filter(Boolean).join("、");
  if (vol.slice(0,i+1).some(v => v > 0)) {
    const prior = vol.slice(Math.max(0,i-5), i);
    const mean = prior.length ? prior.reduce((a,b) => a+b, 0) / prior.length : 0;
    const volume = mean > 0 ? `当分钟成交量是此前 ${prior.length} 分钟均量的 ${(vol[i]/mean).toFixed(2)} 倍。` : "";
    rows.push(["量价位置", `${INTRADAY_TIMES[i]}${moves ? " " + moves : ""}，股价 ${price(closes[i])} 元，相对当时分时均价（VWAP 估算）${price(avg[i])} 元偏离 ${formatReturnPct(closes[i]/avg[i]-1)}。${volume}`]);
  }
  if (view.terminal?.reason === "completed_drawdown") {
    rows.push(["回撤决胜", `收益打平。按开局资产计算，你的最大回撤为 ${(me.mdd*100).toFixed(2)}%，对手为 ${(opp.mdd*100).toFixed(2)}%。`]);
  } else if (me.trades.length) {
    // Each unit added or removed contributes signed (close - fill) vs holding.
    const close = closes.at(-1);
    const contribution = side => me.trades.filter(t => t.side === side)
      .reduce((sum,t) => sum + (close - t.priceCents) * (side === "buy" ? 1 : -1), 0) / (2 * prev);
    const parts = [["buy","买入"],["sell","卖出"]].filter(([side]) => me.trades.some(t => t.side === side))
      .map(([side,label]) => label + "合计 " + formatReturnPct(contribution(side)));
    rows.push(["交易贡献", `以一直持有底仓为基准，按收盘价 ${price(close)} 元折算：${parts.join("，")}，净贡献 ${formatReturnPct(me.alpha)}。`]);
  } else {
    rows.push(["底仓回撤", `你全程持有 1 份，最大回撤为 ${(me.mdd*100).toFixed(2)}%（按开局资产计算）。`]);
  }
  return rows;
}
