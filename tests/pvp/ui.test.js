import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildKlineOption, relaxPvpMarkers } from "../../js/kline-option.js";
import {
  formatRemain,
  formatWinRate,
  lockCaption,
  marksFromView,
  opponentLockText,
  pvpEntryVisible,
  reasonLabel,
  resultHeadline,
  roundCaption,
} from "../../js/pvp/copy.js";

const root = new URL("../../", import.meta.url);

test("pvp copy names the round, the lock, and the result in words", () => {
  assert.equal(pvpEntryVisible({}), false);
  assert.equal(pvpEntryVisible({ pvpBattle: true }), true);
  assert.equal(
    roundCaption({ status: "playing", round: 4, market: { revealedDay: 4 } }),
    "决策回合 4/29"
  );
  assert.equal(lockCaption({ submitting: true }), "提交中");
  assert.equal(lockCaption({ locked: true }), "已锁定");
  assert.equal(lockCaption({}), "尚未锁定");
  assert.equal(opponentLockText(false), "未锁定");
  assert.equal(opponentLockText(true), "已锁定");
  assert.equal(reasonLabel("completed_drawdown"), "回撤决胜");
  assert.equal(reasonLabel("forfeit"), "认输");
  assert.equal(reasonLabel("ready_timeout"), "准备超时");
  assert.equal(
    resultHeadline({ terminal: { reason: "completed_drawdown" }, me: { outcome: "win" } }),
    "收益相同，回撤更小，你赢了"
  );
  assert.equal(
    resultHeadline({ terminal: { reason: "forfeit" }, me: { outcome: "win" } }),
    "对手认输，你赢了"
  );
  assert.equal(
    resultHeadline({ terminal: { reason: "ready_timeout" } }),
    "准备超时，本局没有扣费"
  );
  assert.equal(formatRemain(1500), "2 秒");
  assert.equal(formatWinRate(null), "");
  assert.equal(formatWinRate(0), "0.0%");
  assert.equal(formatWinRate(0.5), "50.0%");
  assert.equal(
    resultHeadline({ terminal: { reason: "account_unavailable" }, me: { outcome: "win" } }),
    "对手账号不能继续，你赢了"
  );
  assert.equal(resultHeadline({ terminal: { reason: "admin_abort" } }), "系统结束了这局");
  const marks = marksFromView({
    resolvedActions: [{ round: 1, me: "buy", opponent: "sell" }],
    terminal: { type: "completed" },
    market: { bars: [{ label: "d30" }] },
  });
  assert.deepEqual(marks, [
    { label: "d2", side: "me", kind: "buy" },
    { label: "d2", side: "opponent", kind: "sell" },
    { label: "d30", side: "me", kind: "valuation" },
  ]);
});

test("PvP room supports ephemeral free-text messages beside the existing presets", () => {
  const html = readFileSync(new URL("index.html", root), "utf8");
  const room = readFileSync(new URL("js/pvp/room.js", root), "utf8");
  const css = readFileSync(new URL("css/pvp.css", root), "utf8");
  const taunts = readFileSync(new URL("server/src/lib/pvp/taunts.js", root), "utf8");
  assert.match(html, /id="pvpMsgForm"/);
  assert.match(html, /id="pvpMsgInput"[^>]*maxlength="64"/);
  assert.match(html, /id="pvpMsgCount"/);
  assert.match(room, /const PRESET_TAUNT_MS = 3200/);
  assert.match(room, /const CUSTOM_TAUNT_MS = 4500/);
  assert.match(room, /event\.isCustom === true/);
  assert.match(room, /event\.isComposing \|\| event\.keyCode === 229/);
  assert.match(room, /node\.textContent = text \|\| ""/);
  assert.match(css, /\.pvp-msg-custom\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /max-width:\s*min\(220px, 78vw\)/);
  assert.match(css, /\.pvp-seat-me \.pvp-taunt-bubble\s*\{[^}]*left:\s*0/);
  assert.match(taunts, /MAX_TAUNT_CODEPOINTS = 32/);
  assert.match(taunts, /isCustom/);
});

test("pvp chart uses h/d labels and shape markers, candles stay red and green", () => {
  const bars = [
    { label: "h1", open: 10, close: 11, low: 9, high: 12, volume: 1.5 },
    { label: "d1", open: 11, close: 10, low: 9.5, high: 12.5, volume: 2 },
  ];
  const opt = buildKlineOption({
    mode: "pvp",
    bars,
    historyLength: 1,
    pvpMarks: [
      { label: "d1", side: "me", kind: "buy" },
      { label: "d1", side: "opponent", kind: "sell" },
    ],
  });
  assert.deepEqual(opt.xAxis[0].data, ["h1", "d1"]);
  const points = opt.series[0].markPoint.data;
  const mine = points.find((point) => point.value === "买");
  const opp = points.find((point) => point.value === "对手卖");
  assert.equal(mine.symbol, "roundRect");
  assert.equal(mine.itemStyle.color, "#e05252");
  assert.equal(mine.label.show, true);
  assert.equal(mine.label.formatter, "{c}");
  assert.equal(mine.symbolOffset[0], 0);
  assert.ok(mine.symbolOffset[1] >= 24);
  assert.equal(opp.label.show, false);
  assert.equal(opp.symbolOffset[0], 0);
  assert.equal(opp.symbolOffset[1], -10);
  assert.equal(opp.symbol, "triangle");
  assert.equal(opp.symbolRotate, 180);
  assert.deepEqual(opp.symbolSize, [12, 12]);
  assert.equal(opp.itemStyle.color, "transparent");
  assert.match(String(opp.itemStyle.borderColor), /7c4dff/i);
  const oppBuy = buildKlineOption({
    mode: "pvp",
    bars,
    historyLength: 1,
    pvpMarks: [{ label: "d1", side: "opponent", kind: "buy" }],
  }).series[0].markPoint.data.find((point) => point.value === "对手买");
  assert.equal(oppBuy.itemStyle.borderColor, "#2f6fed");
  assert.equal(oppBuy.itemStyle.color, "transparent");
  assert.equal(oppBuy.symbolRotate, 0);
  assert.equal(oppBuy.symbolOffset[1], 10);
  assert.equal(oppBuy.symbol, "triangle");
  assert.equal(opt.tooltip.triggerOn, "click");
  assert.equal(opt.animation, false);
  const valued = buildKlineOption({
    mode: "pvp",
    bars,
    historyLength: 1,
    pvpMarks: [{ label: "d1", side: "me", kind: "valuation" }],
  }).series[0].markPoint.data.find((point) => point.value === "期末估值");
  assert.ok(valued);
  assert.equal(valued.label.show, true);
  assert.doesNotMatch(JSON.stringify(valued), /"估值"/);
  assert.equal(opt.series[0].itemStyle.color, "#e05252");
  assert.equal(opt.series[0].itemStyle.color0, "#3db86a");
  // 横轴日期去掉后，用金色虚线标出「第 1 天」：线画在最后一根历史 K 线与第 1 天之间。
  assert.equal(opt.series[0].markLine.data[0].xAxis, 0.5);
  assert.match(opt.series[0].markLine.data[0].label.formatter, /第1天|开局/);
  assert.equal(opt.series[0].barWidth, "76%");
  assert.equal(opt.grid[0].right, 18); // enough room for the final own pill without a 40px diamond
  assert.ok(opt.grid[0].left < 56); // numeric ticks only; no rotated title
  assert.equal(opt.dataZoom[0].start, 0);
  assert.equal(opt.dataZoom[0].end, 100);
  assert.equal(opt.dataZoom[0].maxSpan, 100);
  const bottomAxis = opt.xAxis[opt.xAxis.length - 1];
  assert.equal(bottomAxis.axisLabel.formatter("h1"), "");
  assert.equal(bottomAxis.axisLabel.formatter("h15"), "");
  assert.equal(bottomAxis.axisLabel.formatter("d1"), "1");
  assert.equal(bottomAxis.axisLabel.formatter("d12"), "12");
  const many = Array.from({ length: 60 }, (_, i) => ({
    label: i < 30 ? `h${i + 1}` : `d${i - 29}`, open: 1, close: 1, low: 1, high: 1, volume: 1,
  }));
  const dayOne = many.slice(0, 31);
  const wide = buildKlineOption({
    mode: "pvp", bars: dayOne, historyLength: 30, chartWidth: 1200, showDataZoomSlider: false,
  });
  assert.equal(wide.dataZoom[0].start, 0);
  assert.equal(wide.dataZoom[0].end, 100);
  assert.equal(wide.dataZoom[0].maxSpan, 100);
  const narrow = buildKlineOption({
    mode: "pvp", bars: many, historyLength: 30, chartWidth: 360, showDataZoomSlider: false,
  });
  assert.equal(narrow.dataZoom[0].start, 0);
  assert.equal(narrow.dataZoom[0].end, 100);
  assert.ok(narrow.dataZoom[0].maxSpan >= 100);
  const kept = buildKlineOption({
    mode: "pvp", bars: many, historyLength: 30, showDataZoomSlider: false, resetDataZoom: false,
  });
  assert.equal(kept.dataZoom[0].start, undefined);
  assert.equal(kept.dataZoom[0].end, undefined);
  assert.equal(kept.dataZoom[0].maxSpan, 100);
  const tip = opt.tooltip.formatter([{ seriesName: "K线", dataIndex: 0, data: [] }]);
  assert.doesNotMatch(tip, /h1/);
  assert.match(tip, /量 /);
  assert.doesNotMatch(tip, /2024|万手/);
  const dayTip = opt.tooltip.formatter([{ seriesName: "K线", dataIndex: 1, data: [] }]);
  assert.match(dayTip, /第1天/);
});

test("hub keeps 选择玩法 and hides the battle entry until the flag is on", () => {
  const html = readFileSync(new URL("index.html", root), "utf8");
  const sim = html.split('id="simHub"')[1].split('id="playModes"')[0];
  assert.match(sim, /选择玩法/);
  assert.match(sim, /id="pvpEntryCard" hidden/);
  assert.match(html, /id="pvpLobbyScreen"/);
  assert.match(html, /id="pvpRoomScreen"/);
  assert.match(html, /id="pvpResultScreen"/);
  assert.doesNotMatch(html, /id="pvpHistoryScreen"/);
  assert.doesNotMatch(html, /id="duelStats"/);
  assert.match(html, /现在没有可约战的对手。也可以去玩幽灵对局，或稍后再来。/);
  assert.match(html, /打开应用就能被约到/);
  assert.match(html, /id="pvpReadyMarkMe"/);
  assert.match(html, /id="pvpReadyMarkOpp"/);
  assert.match(html, /id="pvpInviteIgnore"/);
  assert.match(html, /id="pvpInviteAccept"/);
  assert.match(html, /id="pvpInviteDecline"/);
  assert.doesNotMatch(html, /id="pvpReportToggle"/);
  assert.match(html, /id="pvpWinDialog"/);
  assert.match(html, /id="pvpShareBtn"/);
  assert.match(html, /id="pvpLobbyLoading"/);
  assert.match(html, /id="pvpTradePrimary"/);
  assert.match(html, /id="pvpMsgOpen"/);
  assert.match(html, /id="pvpMsgPicker"/);
  assert.match(html, /assets\/controls\/ctl-buy-default\.png/);
  assert.match(html, /assets\/controls\/ctl-msg-default\.png/);
  assert.match(html, /assets\/controls\/ctl-hold-default\.png/);
  assert.doesNotMatch(html, /进厂打螺丝|啥都拿不住/);
  assert.match(html, /技术回调，慌个锤子/);
  assert.match(html, /id="pvpHold"/);
  assert.match(html, /aria-label="保持"/);
  assert.match(html, /id="pvpBuy"/);
  assert.match(html, /id="pvpSell"/);
  assert.match(html, /id="pvpTradeSegment"/);
  const [mainResult, settleDialog] = html.split('id="pvpWinDialog"');
  assert.doesNotMatch(mainResult, /id="pvpResultRatingBox"/);
  assert.match(settleDialog, /id="pvpResultRatingBox"[\s\S]*id="pvpWinOk"/);
  assert.match(html, /assets\/pvp\/settle-buy-hold\.png/);
  assert.doesNotMatch(html, /收益决胜/);
  assert.doesNotMatch(html, /嘲讽/);
  assert.doesNotMatch(html, /正常结束/);
  assert.match(html, /id="pvpBattleTop"/);
  assert.doesNotMatch(html, /id="pvpTrade"/);
  assert.match(html, /id="pvpReadyClockNum">30</);
  assert.match(html, /id="pvpWinMeAvatar"/);
  assert.match(html, /id="pvpWinOppAvatar"/);
  assert.match(html, /id="pvpWinIdentity"/);
  assert.match(html, /id="pvpWinPeriod"/);
  assert.match(html, /id="pvpResultPeriod"/);
  assert.doesNotMatch(html, /id="pvpWinMeMdd"/);
  assert.doesNotMatch(html, /id="pvpWinOppMdd"/);
  assert.doesNotMatch(html, /id="pvpSelfLock"/);
  assert.doesNotMatch(html, /尚未锁定/);
  assert.match(html, /id="pvpResultRatingBox"/);
  assert.match(html, /买入持有/);
  assert.doesNotMatch(html, /id="pvpAvailable"/);
  assert.doesNotMatch(html, /看到第/);
  assert.doesNotMatch(html, /已见第/);
  assert.match(html, /留下/);
  assert.match(html, /回到大厅（计时继续）/);
  assert.match(html, /认输/);
  assert.match(html, /切到后台后，计时仍按服务器继续/);
  assert.match(html, /id="pvpResultHeadline"/);
  assert.match(html, /id="pvpStatsOpen"/);
  const lobby = readFileSync(new URL("js/pvp/lobby.js", root), "utf8");
  const room = readFileSync(new URL("js/pvp/room.js", root), "utf8");
  assert.match(lobby, /eligibility\?\.message/);
  assert.doesNotMatch(`${lobby}\n${room}`, /resetGame|fastForward|fast-forward|beforeunload/);
  assert.match(readFileSync(new URL("css/style.css", root), "utf8"), /pvp\.css/);
  const resultHtml = html.split('id="pvpResultScreen"')[1].split('id="pvpInviteDialog"')[0];
  assert.doesNotMatch(resultHtml, /id="pvpReportPanel"/);
  assert.doesNotMatch(resultHtml, /id="pvpResultHistory"/);
  assert.match(resultHtml, /保存战绩图/);
  assert.match(resultHtml, /分享给朋友/);
  assert.match(resultHtml, /id="pvpResultShareFriend"/);
  assert.match(resultHtml, /class="pvp-gift-row"/);
  assert.match(resultHtml, /aria-label="花花"/);
  assert.match(resultHtml, /aria-label="番茄"/);
  assert.match(resultHtml, /aria-label="烟斗"/);
  assert.match(resultHtml, /aria-label="咖啡"/);
  assert.match(resultHtml, /🌸/);
  assert.match(resultHtml, /🍅/);
  assert.match(resultHtml, /💨/);
  assert.match(resultHtml, /☕/);
  assert.doesNotMatch(resultHtml.split('id="pvpWinDialog"')[1] || "", /回撤/);
  assert.doesNotMatch(resultHtml, /用来对照你的/);
  assert.doesNotMatch(resultHtml, /这是段位分的变化/);
  assert.doesNotMatch(resultHtml.split('id="pvpReadyPanel"')[0], /还未准备/);
  assert.match(html, /id="pvpResultRatingRange"/);
  const profile = readFileSync(new URL("js/pvp/profile-battle.js", root), "utf8");
  const resultJs = readFileSync(new URL("js/pvp/result.js", root), "utf8");
  assert.doesNotMatch(profile, /累计收益/);
  assert.match(profile, /formatWinRate/);
  assert.match(resultJs, /复盘分析暂时不可用，胜负和奖励不受影响/);
  assert.match(readFileSync(new URL("js/pvp/analysis-view.js", root), "utf8"), /波段分析/);
  assert.match(readFileSync(new URL("js/pvp/analysis-view.js", root), "utf8"), /当时信号/);
  assert.match(readFileSync(new URL("js/pvp/analysis-view.js", root), "utf8"), /不决定胜负/);
  assert.match(profile, /升级还需/);
  assert.match(profile, /rankPoints/);
  assert.doesNotMatch(profile, /段位分 \$\{profile\.rating\}/);
  assert.doesNotMatch(resultJs, /pvpReportToggle|pvpResultBlock|wireReport|wireBlock/);
  assert.match(resultJs, /savePvpShareImage/);
  assert.doesNotMatch(resultJs, /pvpBuy|累计收益/);
  assert.doesNotMatch(resultJs, /这是段位分的变化/);
  assert.match(resultJs, /celebrate = false/);
  assert.match(room, /celebrate:\s*true/);
  const analysis = readFileSync(new URL("js/pvp/analysis-view.js", root), "utf8");
  assert.doesNotMatch(analysis, /下面是这段行情|技术复盘/);
  const notices = readFileSync(new URL("js/pvp/notices.js", root), "utf8");
  assert.match(notices, /送来\$\{GIFT_NAME\[kind\]\}/);
  assert.match(notices, /烟斗/);
  assert.match(notices, /咖啡/);
  assert.match(notices, /GIFT_MS = 1700/);
  assert.match(notices, /🌸/);
  assert.doesNotMatch(notices, /<svg/);
  assert.doesNotMatch(notices, /送来 \$\{emoji\}/);
  const css = readFileSync(new URL("css/pvp.css", root), "utf8");
  assert.match(css, /pvp-settle-card/);
  assert.match(css, /max-width:\s*360px/);
  assert.match(css, /pvp-gift-caption/);
  assert.match(css, /\.pvp-gift-row \{[^}]*flex-wrap:\s*wrap;/);
  assert.match(css, /position:\s*absolute/);
  assert.match(room, /已行动/);
  assert.doesNotMatch(room, /pvpSelfLock|lockCaption|opponentLockText/);
  assert.match(lobby, /链接已复制，可粘贴到微信发给好友/);
  assert.match(lobby, /navigator\.share/);
  assert.match(lobby, /StockGameApp/);
  assert.match(lobby, /getInvitePayload/);
  const inviteShare = readFileSync(new URL("js/pvp/invite-share.js", root), "utf8");
  assert.match(inviteShare, /buildBattleSharePayload/);
  const shareCopy = readFileSync(new URL("js/pvp/copy.js", root), "utf8");
  assert.match(shareCopy, /invite\.html\?c=/);
  assert.match(shareCopy, /buildBattleInviteUrl/);
  assert.match(shareCopy, /早知道当初不炒了/);
  const inviteHtml = readFileSync(new URL("invite.html", root), "utf8");
  assert.match(inviteHtml, /property="og:title"/);
  assert.match(inviteHtml, /property="og:image"/);
  assert.match(inviteHtml, /property="og:description"/);
  assert.match(inviteHtml, /#\/pvp\/join\//);
  assert.match(html, /routePvpPath/);
  const play = html.split('id="pvpPlayPanel"')[1].split('id="pvpLeaveDialog"')[0];
  assert.doesNotMatch(play, /锁定/);
  assert.match(resultJs, /formatCoin/);
  assert.match(lobby, /pvp-recent-mark/);
  assert.match(lobby, /is-win/);
  assert.match(css, /pvp-recent-mark/);
  assert.match(room, /pvpTradePrimary/);
  assert.match(room, /postTaunt|match\.taunt/);
  assert.match(room, /pvp-trade-bar|paintTopClocks|pvpMsgOpen|pvpBottom|bottomMode/);
  assert.match(room, /assets\/controls\/ctl-/);
  assert.match(resultJs, /marketMissing|paintResultBody/);
  assert.match(resultJs, /pvpResultRatingRange/);
  assert.match(resultJs, /对手收益/);
  assert.doesNotMatch(resultJs, /回撤 \$\{escapeHtml\(formatPpm\(view\?\.me\?\.mddPpm\)\)/);
  assert.doesNotMatch(resultJs, /nickname \|\| "对手"\}收益/);
  assert.match(readFileSync(new URL("js/pvp/profile-battle.js", root), "utf8"), /更换头像/);
  assert.match(readFileSync(new URL("js/auth.js", root), "utf8"), /for="settingsAvatarFile"/);
  assert.match(css, /pvp-settle-art|pvp-taunt-bubble|pvp-sketch-ctl/);
  assert.match(css, /white-space:\s*nowrap/);
  assert.match(css, /pvp-score\[data-outcome="win"\][\s\S]*box-shadow:\s*none/);
  assert.doesNotMatch(css, /嘲讽/);
});

test("pvp keeps numeric ticks, removes the vertical title and widens aligned panes", () => {
  const bars = [
    { label: "h1", open: 100, close: 110, low: 90, high: 120, volume: 1 },
    { label: "d1", open: 110, close: 100, low: 95, high: 125, volume: 2 },
  ];
  for (const pvpBottom of [null, 'volume', 'macd']) {
    const opt = buildKlineOption({ mode: 'pvp', bars, pvpBottom });
    assert.equal(opt.yAxis[0].name, undefined);
    assert.notEqual(opt.yAxis[0].axisLabel.show, false);
    assert.ok(opt.grid.every(g => g.left === 36 && g.right === 18));
    if (pvpBottom) assert.equal(opt.grid[0].bottom, '28%');
    const range = { min: 90, max: 125 };
    assert.ok(opt.yAxis[0].min(range) < range.min);
    assert.ok(opt.yAxis[0].max(range) > range.max);
    assert.ok(opt.yAxis[0].max(range) - opt.yAxis[0].min(range) < 60);
  }
});

test("pvp chart includes MA legend and MACD panel", () => {
  const bars = Array.from({ length: 40 }, (_, i) => ({
    label: i < 20 ? `h${i + 1}` : `d${i - 19}`,
    open: 10 + i * 0.1,
    close: 10.2 + i * 0.12,
    low: 9.8 + i * 0.1,
    high: 10.5 + i * 0.12,
    volume: 1 + i,
  }));
  const opt = buildKlineOption({ mode: "pvp", bars, historyLength: 20, resetDataZoom: true });
  assert.equal(opt.grid.length, 3);
  assert.equal(opt.xAxis.length, 3);
  assert.equal(opt.yAxis.length, 3);
  const names = opt.series.map((s) => s.name);
  assert.ok(names.includes("MACD"));
  assert.ok(names.includes("DIF"));
  assert.ok(names.includes("DEA"));
  assert.ok(names.includes("5日线"));
  assert.deepEqual(opt.dataZoom[0].xAxisIndex, [0, 1, 2]);
  const tip = opt.tooltip.formatter([
    { seriesName: "K线", dataIndex: 35, data: [] },
    { seriesName: "5日线", dataIndex: 35, data: 12.5 },
    { seriesName: "DIF", dataIndex: 35, data: 0.12 },
  ]);
  assert.match(tip, /5日线/);
  assert.match(tip, /DIF/);
});


test("battle chart can hide MA legend and toggle bottom indicator pane", () => {
  const bars = [
    { label: "h1", open: 10, close: 11, low: 9, high: 12, volume: 1.5 },
    { label: "d1", open: 11, close: 10, low: 9.5, high: 12.5, volume: 2 },
  ];
  const vol = buildKlineOption({
    mode: "pvp", bars, historyLength: 1, showLegend: false, pvpBottom: "volume", resetDataZoom: true,
  });
  assert.equal(vol.legend.show, false);
  assert.equal(vol.grid.length, 2);
  assert.ok(vol.series.some((s) => s.name === "成交量"));
  assert.ok(!vol.series.some((s) => s.name === "MACD"));
  const macd = buildKlineOption({
    mode: "pvp", bars, historyLength: 1, showLegend: false, pvpBottom: "macd", resetDataZoom: true,
  });
  assert.equal(macd.grid.length, 2);
  assert.ok(macd.series.some((s) => s.name === "MACD"));
  assert.ok(!macd.series.some((s) => s.name === "成交量"));
});

test("own text pills keep their lanes while opponent pins start close to the wick", () => {
  const bars = Array.from({ length: 12 }, (_, i) => ({
    label: i < 4 ? `h${i + 1}` : `d${i - 3}`,
    open: 10, close: 10.5, low: 9.5, high: 11, volume: 1,
  }));
  const opt = buildKlineOption({
    mode: "pvp", bars, historyLength: 4,
    pvpMarks: [
      { label: "d1", side: "me", kind: "buy" },
      { label: "d1", side: "opponent", kind: "buy" },
      { label: "d2", side: "opponent", kind: "buy" },
      { label: "d2", side: "me", kind: "sell" },
      { label: "d2", side: "opponent", kind: "sell" },
      { label: "d8", side: "me", kind: "buy" },
    ],
  });
  const points = opt.series[0].markPoint.data;
  const rect = (p) => {
    const half = p.symbolSize[1] / 2;
    const c = p.symbolOffset[1];
    return { x: points.indexOf(p), lo: c - half, hi: c + half, label: p.coord[0], above: c < 0 };
  };
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const a = points[i];
      const b = points[j];
      if (a.pvpOpponent || b.pvpOpponent) continue;
      if ((a.symbolOffset[1] < 0) !== (b.symbolOffset[1] < 0)) continue;
      const dx = Math.abs(Number(a.coord[0].slice(1)) - Number(b.coord[0].slice(1)));
      if (dx >= 4) continue;
      const ra = rect(a);
      const rb = rect(b);
      assert.ok(ra.hi <= rb.lo || rb.hi <= ra.lo, `${a.value}@${a.coord[0]} overlaps ${b.value}@${b.coord[0]}`);
    }
  }
  for (const p of points.filter(p => p.pvpOpponent)) assert.equal(Math.abs(p.symbolOffset[1]), 10);
  const far = points.find((p) => p.coord[0] === "d8");
  assert.ok(far.symbolOffset[1] < 30, "an isolated mark stays next to its candle");
});

test("pixel pass pushes overlapping marks apart and is idempotent (PVP-04)", () => {
  // Fake chart: x = 10px per bar, y = price * 4 (so same-price bars share the same pixel row).
  const labels = ["d1", "d2", "d3"];
  const applied = [];
  let finished = null;
  const chart = {
    getHeight: () => 300,
    convertToPixel: (_axes, coord) => [labels.indexOf(coord[0]) * 10 + 20, 200 - Number(coord[1]) * 4],
    setOption: (opt) => applied.push(opt.series[0].markPoint.data),
    on: (name, fn) => { if (name === "finished") finished = fn; },
  };
  const base = labels.map((label) => ({
    coord: [label, 10],
    value: "对手买",
    symbolSize: [40, 40],
    symbolOffset: [0, 26],
  }));
  const raf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => fn();
  try {
    relaxPvpMarkers(chart, base);
    assert.equal(applied.length, 1);
    const rects = applied[0].map((p) => ({ cy: 160 + p.symbolOffset[1], h: p.symbolSize[1] }));
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        assert.ok(Math.abs(rects[i].cy - rects[j].cy) >= 40, "40px diamonds on neighbouring bars must not overlap");
      }
    }
    // Re-running from the pristine base gives the same answer, so nothing compounds.
    finished();
    assert.equal(applied.length, 1);
    assert.equal(base[0].symbolOffset[1], 26, "the caller's base data is never mutated");
  } finally {
    globalThis.requestAnimationFrame = raf;
  }
});


test('PvP day tooltip reports both players without persistent opponent text', () => {
  const bars = [{ label: 'd4', open: 100, close: 101, low: 99, high: 102, volume: 1 }];
  const opt = buildKlineOption({ mode: 'pvp', bars, pvpMarks: [
    { label: 'd4', side: 'opponent', kind: 'sell' },
    { label: 'd4', side: 'me', kind: 'buy' },
    { label: 'd5', side: 'opponent', kind: 'buy' },
  ] });
  const text = opt.tooltip.formatter([{ seriesName: 'K线', dataIndex: 0 }]);
  assert.match(text, /第4天/); assert.match(text, /对手 · 卖出/); assert.match(text, /我 · 买入/);
  assert.doesNotMatch(text, /对手 · 买入/);
  const sell = opt.series[0].markPoint.data.find(p => p.pvpOpponent);
  assert.match(opt.series[0].markPoint.tooltip.formatter({ data: sell }), /第4天 · 对手卖/);
});

test('pixel pass keeps opponent date pins closest to wicks without shifting candle dates', () => {
  const applied = [];
  const base = [
    { coord: ['d1', 100], pvpOpponent: false, symbolSize: [28,18], symbolOffset: [0,-25] },
    { coord: ['d1', 100], pvpOpponent: true, symbolSize: [12,12], symbolOffset: [0,-10] },
    { coord: ['d2', 100], pvpOpponent: true, symbolSize: [12,12], symbolOffset: [0,-10] },
  ];
  const chart = { getHeight: () => 300, on() {},
    convertToPixel: (_axis, coord) => [coord[0] === 'd1' ? 100 : 120,100],
    setOption: opt => applied.push(opt.series[0].markPoint.data),
  };
  const raf = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = f => f();
  try {
    relaxPvpMarkers(chart, base);
    const pins = applied[0].filter(p => p.pvpOpponent);
    assert.ok(pins.every(p => p.symbolOffset[0] === 0 && p.symbolOffset[1] === -10));
    const mine = applied[0].find(p => !p.pvpOpponent);
    assert.ok(mine.symbolOffset[1] <= -26);
    assert.deepEqual(base[0].symbolOffset, [0,-25]);
  } finally { globalThis.requestAnimationFrame = raf; }
});
