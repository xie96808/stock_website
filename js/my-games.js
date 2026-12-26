/** Stage 3: my games list + basic stats */
import { coinAmountHtml, coinLabelHtml, unitIconsHtml } from "./unit-icons.js";
import { api, getAuthState, openAuthModal, showToast } from "./auth.js";
import { fetchMyStats } from "./game-sync.js";
import {
  Route,
  prepareScreen,
  activateScreen,
  deactivateScreen,
  setHeaderChrome,
  setRouteHash,
} from "./screen-router.js";
import { formatShanghaiDateTime } from "./time.js";
import { captureOrigin, mountBackBars } from "./nav-back.js";

/** 列表每条标出玩法：统计卡只算经典局，列表却包含所有玩法，不标会以为是经典局。 */
const GAME_KIND_LABELS = {
  intraday: "单人分时",
  ghost: "幽灵对局",
  archive_practice: "历史练习",
  classic: "经典练习",
  oneshot: "一把梭",
  survival: "生存模式",
  daily: "今日挑战",
  puzzle: "残局",
  stake: "韭币局（日 K）",
};
export function gameKindLabel(kind) {
  return GAME_KIND_LABELS[kind] || GAME_KIND_LABELS.classic;
}

/** 韭币局 rows: 「投入 100 → 到账 127（+27）」 under the return. Empty for every other game. */
export function stakeNetChip(stake) {
  if (!stake || stake.status !== "settled") return "";
  const net = Number(stake.net) || 0;
  const cls = net > 0 ? "pos" : net < 0 ? "neg" : "";
  const sign = net > 0 ? "+" : "";
  return `<div class="my-game-stake"><span>投入 ${stake.amount} → 到账 ${stake.payout}</span> <b class="${cls}">${sign}${net} 韭币</b></div>`;
}


/** 战绩列表里的复盘按钮文案：买过 → 重看；没买 → 带价格；不支持的玩法不显示。 */
export function reviewButtonCopy(review) {
  if (!review || !review.supported) return null;
  if (review.owned && review.owned.route) {
    return { label: review.owned.hold ? "重看复盘 · 含死拿" : "重看复盘", owned: true };
  }
  return { label: "复盘 · 30 韭币", owned: false };
}

function fmtPct(ppm) {
  if (ppm == null) return "—";
  const v = ppm / 10000;
  return (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
}

const tabs = { all:"全部", day:"日 K", intraday:"分时", pvp:"双人", puzzle:"残局" };
let tab = "all";
let filter = "all";
let cursors = [""];
let owner, version = 0, returnY = 0;
const el = id => document.getElementById(id);
const signed = n => (n > 0 ? "+" : "") + Number(n).toLocaleString("zh-CN");
const tone = n => n > 0 ? "pos" : n < 0 ? "neg" : "";

export function archiveRow(g) {
  const pvp = g.source === "pvp";
  const intra = g.source === "intraday";
  const forfeited = g.status === "forfeited";
  const mode = pvp ? (g.gameKind === "intraday" ? "分时对战" : "日 K 对战") : gameKindLabel(g.gameKind);
  const outcome = {win:"胜", loss:"负", draw:"平"}[g.outcome] || "";
  const title = pvp ? `对战 · ${g.stockName || "对手"}` : g.stockName || mode;
  const when = formatShanghaiDateTime(g.finishedAt);
  const rv = reviewButtonCopy(g.review);
  const action = pvp ? (g.owned ? "重看复盘" : "查看战报")
    : intra ? (forfeited ? "" : g.owned ? "重看复盘" : "查看分时")
    : rv?.label;
  const meta = g.source === "day"
    ? `<span class="my-game-kind">${escapeHtml(gameKindLabel(g.gameKind))}</span> · ${g.fillMode === "same_close" ? "当日收盘" : "次日开盘"}`
    : `<span class="my-game-kind">${mode}</span>${outcome ? " · "+outcome : ""}${forfeited ? " · 已放弃" : ""}`;
  const metric = g.net == null ? fmtPct(g.returnPpm) : coinAmountHtml(signed(g.net), {size:16});
  const trades = g.tradeCount == null || forfeited ? "" : ` · 成交 ${Number(g.tradeCount)} 笔`;
  const stake = g.stake ? `投入 ${coinAmountHtml(g.stake.amount)} → 到账 ${coinAmountHtml(g.stake.payout)}` : "";
  const detail = [stake, g.net != null && g.returnPpm != null ? "收益率 "+fmtPct(g.returnPpm) : ""].filter(Boolean).join(" · ");
  return `<article class="my-game-item" data-source="${g.source}" data-id="${escapeHtml(g.gameId)}">
    <div class="my-game-main"><strong>${escapeHtml(title)} <span class="code">${escapeHtml(g.stockCode || "")}</span></strong>
      <b class="ret ${tone(g.net ?? g.returnPpm)}">${metric}</b></div>
    <div class="my-game-meta">${meta.replace("韭币", coinLabelHtml())}${trades}</div>
    ${detail ? `<div class="my-game-meta">${detail}</div>` : ""}
    <div class="archive-actions"><small>${escapeHtml(when || "—")}</small>
      <button type="button" data-star aria-pressed="${g.starred}" aria-label="${g.starred ? "取消收藏" : "收藏"}">${g.starred ? "★" : "☆"}</button>
      ${action ? `<button type="button" class="my-game-review ${g.owned ? "is-owned" : ""}" data-open>${unitIconsHtml(action)}</button>` : ""}
    </div></article>`;
}

function resetPage() {
  cursors = [""];
  return loadPanel();
}

function mount() {
  const screen = document.createElement("section");
  screen.id = "myGamesScreen";
  screen.className = "my-games-screen";
  screen.innerHTML = `<div class="my-games-wrap">
    <div class="sg-backbar" data-sg-back="my-games"></div>
    <div class="my-games-head"><h2>我的战绩</h2></div>
    <div class="archive-tabs" role="group" aria-label="玩法">
      ${Object.entries(tabs).map(([id,label])=>`<button type="button" data-tab="${id}">${label}</button>`).join("")}
    </div>
    <div class="my-games-stats" id="myGamesStats"></div>
    <p class="my-games-stats-note" id="myGamesStatsNote"></p>
    <div class="my-games-filters">
      <button type="button" data-filter="starred">★ 收藏</button>
      <button type="button" data-filter="owned">已解锁</button>
      <select id="myGamesFillMode" aria-label="成交方式" class="my-games-select sketch-select">
        <option value="">全部成交方式</option><option value="next_open">次日开盘</option><option value="same_close">当日收盘</option>
      </select>
      <button type="button" id="myGamesRefreshBtn">↻ 刷新</button>
    </div>
    <div class="my-games-list" id="myGamesList" aria-live="polite"></div>
    <div class="archive-pager" hidden><button type="button" id="archivePrev">上一页</button>
      <span id="archivePage"></span><button type="button" id="archiveNext">下一页</button></div>
  </div>`;
  document.querySelector(".container").append(screen);
  mountBackBars(screen);
  for (const btn of screen.querySelectorAll("[data-tab]")) btn.onclick = () => {
    tab = btn.dataset.tab;
    el("myGamesFillMode").value = "";
    resetPage();
  };
  for (const btn of screen.querySelectorAll("[data-filter]")) btn.onclick = () => {
    filter = filter === btn.dataset.filter ? "all" : btn.dataset.filter;
    resetPage();
  };
  el("myGamesRefreshBtn").onclick = resetPage;
  el("myGamesFillMode").onchange = resetPage;
  el("myGamesList").addEventListener("click", onAction);
  document.addEventListener("rr:closed", () => {
    if (screen.classList.contains("active")) loadPanel();
  });
  document.addEventListener("stockgame:auth-changed", () => {
    if (owner === getAuthState().user?.id) return;
    version++;
    for (const id of ["myGamesList","myGamesStats","myGamesStatsNote"]) el(id).replaceChildren();
    if (screen.classList.contains("active")) hideMyGames();
  });
  return screen;
}

export async function showMyGames({ resume = false } = {}) {
  const auth = getAuthState();
  if (!auth.user) return openAuthModal("login");
  if (!resume) captureOrigin("my-games");
  else setRouteHash(Route.HOME);
  prepareScreen(Route.MY_GAMES);
  if (!el("myGamesScreen")) mount();
  if (owner !== auth.user.id) {
    owner = auth.user.id;
    tab = filter = "all";
    cursors = [""];
    el("myGamesFillMode").value = "";
  }
  activateScreen(Route.MY_GAMES);
  await loadPanel();
  if (el("myGamesScreen").classList.contains("active")) window.scrollTo(0,resume ? returnY : 0);
}

export function hideMyGames() {
  version++;
  deactivateScreen(Route.MY_GAMES);
  if (typeof window.restoreSimShell === "function") return window.restoreSimShell();
  setHeaderChrome("hidden");
  if (el("startScreen")) el("startScreen").style.display = "flex";
}

async function onAction(ev) {
  const btn = ev.target.closest("button");
  const row = btn?.closest("article");
  if (!row || btn.disabled) return;
  const { source, id } = row.dataset;
  const token = version;
  const current = () => token === version && owner === getAuthState().user?.id && el("myGamesScreen").classList.contains("active");
  btn.disabled = true;
  try {
    if (btn.hasAttribute("data-star")) {
      const starred = btn.getAttribute("aria-pressed") !== "true";
      await api(`/me/archive/${source}/${encodeURIComponent(id)}/favorite`, {method:"POST",body:{starred}});
      if (!current()) return;
      btn.textContent = starred ? "★" : "☆";
      btn.setAttribute("aria-pressed",String(starred));
      btn.setAttribute("aria-label",starred ? "取消收藏" : "收藏");
      if (filter === "starred") await loadPanel();
      return;
    }
    returnY = window.scrollY;
    if (source === "day") {
      const m = await import("./route-replay.js");
      if (current()) await m.openReviewReplay(id);
    } else if (source === "intraday") {
      const [{data},m] = await Promise.all([api(`/intraday/sessions/${encodeURIComponent(id)}`), import("./intraday.js")]);
      if (current()) await m.openArchivedIntraday(data);
    } else {
      const [{data},m] = await Promise.all([api(`/pvp/matches/${encodeURIComponent(id)}`), import("./pvp/result.js")]);
      if (current()) m.showPvpResult(data, {fromArchive:true});
    }
  } catch (err) {
    showToast(err.message || "战绩暂时打不开","error");
  } finally { btn.disabled = false; }
}

async function loadPanel() {
  const token = ++version;
  const screen = el("myGamesScreen");
  const list = el("myGamesList");
  const stats = el("myGamesStats");
  const note = el("myGamesStatsNote");
  const fill = el("myGamesFillMode");
  fill.hidden = tab !== "day";
  for (const b of screen.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
  for (const b of screen.querySelectorAll("[data-filter]")) b.setAttribute("aria-pressed",String(b.dataset.filter === filter));
  const pager = screen.querySelector(".archive-pager");
  pager.hidden = true;
  list.textContent = "加载中…";
  stats.replaceChildren();
  note.textContent = "";
  const params = new URLSearchParams({tab,filter});
  if (!fill.hidden && fill.value) params.set("fillMode",fill.value);
  if (cursors.at(-1)) params.set("cursor",cursors.at(-1));
  try {
    const { data } = await api("/me/archive?"+params);
    if (token !== version || owner !== getAuthState().user?.id) return;
    if (!data.items.length && cursors.length > 1) {
      cursors.pop();
      return loadPanel();
    }
    const s = data.stats;
    const rate = s.count ? (s.wins * 100 / s.count).toFixed(1)+"%" : "—";
    const values = [["对局",s.count], [tab === "pvp" ? "胜率" : tab === "all" ? "胜 / 盈利" : "盈利率",rate],["成交笔数",s.trades],["净盈亏",s.net == null ? "—" : coinAmountHtml(signed(s.net))]];
    stats.innerHTML = values.map(([label,value])=>`<div class="stat-card"><span>${label}</span><strong>${value}</strong></div>`).join("");
    note.textContent = tab === "all" ? "双人按胜负，单人按盈利。净盈亏仅含对局结算。" : "";
    list.innerHTML = data.items.map(archiveRow).join("") || `<p class="my-games-empty">${filter==="starred"?"还没有收藏，点击战绩旁的星标即可收藏":filter==="owned"?"暂无已解锁复盘":"暂无战绩"}</p>`;
    pager.hidden = !data.nextCursor && cursors.length === 1;
    el("archivePage").textContent = `第 ${cursors.length} 页`;
    el("archivePrev").disabled = cursors.length === 1;
    el("archiveNext").disabled = !data.nextCursor;
    const turn = () => { window.scrollTo(0,0); loadPanel(); };
    el("archivePrev").onclick = () => { cursors.pop(); turn(); };
    el("archiveNext").onclick = () => { cursors.push(data.nextCursor); turn(); };
    if (tab === "day" && filter === "all") {
      const classic = await fetchMyStats({fillMode:fill.value}).catch(()=>null);
      if (version === token && classic?.count) note.innerHTML =
        `经典与日 K ${coinLabelHtml()}局（有交易） · 最佳 ${fmtPct(classic.bestReturnPpm)} · 平均 ${fmtPct(classic.avgReturnPpm)} · 胜率 ${escapeHtml(classic.winRate)}%`;
    }
  } catch (err) {
    if (version === token) list.textContent = err.message || "战绩加载失败，请刷新";
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
