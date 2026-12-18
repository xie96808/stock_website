// Price panel only. The frame, player cards, rating and invite are shared with daily PvP.
export function drawIntradayChartDataUrl(view, width, height) {
  const { bars, prevCloseCents: prev } = view?.market || {};
  if (!bars?.length || !(prev > 0)) return "";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const prices = bars.map(row => row[0]);
  const low = Math.min(prev, ...prices);
  const high = Math.max(prev, ...prices);
  const x = i => 18 + (width - 36) * i / Math.max(1, prices.length - 1);
  const y = price => height / 2 - (price - (high + low) / 2) * (height - 36) / Math.max(1, high - low);

  ctx.strokeStyle = "rgba(44,40,36,0.35)";
  ctx.setLineDash([10, 8]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(18, y(prev));
  ctx.lineTo(width - 18, y(prev));
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = "#315a70";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = 5;
  ctx.beginPath();
  prices.forEach((price, i) => ctx.lineTo(x(i), y(price)));
  ctx.stroke();
  for (const trade of view.me?.trades || []) {
    if (!Number.isInteger(trade.index) || !bars[trade.index]) continue;
    ctx.beginPath();
    ctx.arc(x(trade.index), y(prices[trade.index]), 10, 0, Math.PI * 2);
    ctx.fillStyle = trade.side === "buy" ? "#d64545" : "#2f9e5b";
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  return canvas.toDataURL("image/png");
}
