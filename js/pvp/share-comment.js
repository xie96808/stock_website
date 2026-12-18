// Only describe the current match. Missing history is distinct from zero trades.
function profile(view, key) {
  const intra = view.mode === "intraday";
  const actions = intra
    ? view[key]?.trades?.map(t => t.side)
    : view.resolvedActions?.map(row => row[key]);
  if (!actions || (!intra && !actions.length) || actions.some(a => !["hold", "buy", "sell"].includes(a))) {
    return { title: null, count: null };
  }
  const orders = actions.filter(a => a !== "hold");
  const count = orders.length;
  let title;
  if (!count) title = intra ? "底仓钉子户" : "空仓观察员";
  else if (count >= 8) title = intra ? "做 T 快手" : "波段快手";
  else if (count === 1) title = orders[0] === "buy" ? "一买到底" : "先撤了";
  else if (!intra) title = count === 2 ? "一进一出" : "波段选手";
  else if (orders[0] === "sell") title = "先卖派";
  else title = count >= 4 ? "做 T 熟手" : "先买派";
  return { title, count, first: orders[0] };
}

// Use the player's actual exit and close, not the match outcome, to call a 卖飞.
function tradeQuip(view, me, opp) {
  const orders = view.me.trades;
  const last = orders.at(-1);
  const closes = view.market?.bars;
  const exit = last?.priceCents ?? closes?.[last?.index]?.[0];
  const close = closes?.at(-1)?.[0];
  if (last?.side === "sell" && exit > 0 && close > 0 && last.index < closes.length - 1) {
    if (close >= exit * 1.01) return "谁买的我那份，出来谢我一下";
    if (close <= exit * 0.99) return "还好跑了，差点又得补仓";
  }
  const alpha = view.compare?.me?.alpha ?? view.me.alpha;
  if (me.count >= 2 && alpha < 0) return "早知道不做这个T了";
  if (me.count >= 2 && alpha > 0 && view.compare?.opponent?.alpha < 0) {
    return "我说这差价哪来的，原来是你";
  }
  if (me.count >= 2 && alpha > 0) return "今天这手没白痒";
  if (me.first === "buy" && opp.first === "sell") return "刚才那单是你卖给我的吧";
  if (me.first === "sell" && opp.first === "buy") return "接我那单的是你啊";
  return null;
}

export function shareComment(view) {
  const me = profile(view, "me");
  const opp = profile(view, "opponent");
  const reason = view.terminal?.reason;
  const win = view.me?.outcome === "win";
  const loss = view.me?.outcome === "loss";
  const intra = view.mode === "intraday";
  if (view.status === "aborted" || reason === "forfeit" || reason === "afk") {
    return { titles: [], quote: "这就散场了？" };
  }
  let quote;
  if (reason === "completed_drawdown") quote = win ? "还好回撤也算" : "早知道还得比回撤";
  else if (me.count == null || opp.count == null) quote = "这票谁还记得";
  else if (!me.count && !opp.count) quote = intra ? "敢情咱俩都没敢动" : "咱俩光看热闹了";
  else if (view.me?.outcome === "draw") quote = "连个零头都没拉开";
  else if (!me.count && win) quote = intra ? "我就拿个底仓也能赢啊" : "空仓居然赢了";
  else if (!me.count && loss) quote = intra ? "早知道我也动两下" : "等了个寂寞";
  else if (win && view.me.returnPpm < 0 && view.opponent?.returnPpm < 0) quote = "亏成这样还能赢？";
  else if (loss && !opp.count) quote = intra ? "忙活半天还不如不动" : "我还没跑赢空仓";
  else if (!intra && win && me.count === 1 && opp.count >= 4) quote = "你忙你的，我就捂着";
  else if (!intra && loss && me.count === 1 && me.first === "buy") quote = "买完就舍不得卖了";
  else if (intra) quote = tradeQuip(view, me, opp);
  if (!quote && me.count >= 6 && loss) quote = "手欠，真就管不住";
  if (!quote && me.count >= 6) quote = "手都点酸了";
  if (!quote && me.count === opp.count) quote = "咱俩是不是看的同一个群";
  if (!quote) quote = win ? "这把先截图" : "这张别往群里发";
  return { titles: [me.title, opp.title], quote };
}
