/** Stage 3: my games list + basic stats */
import { coinAmountHtml, coinLabelHtml, unitIconsHtml } from "./unit-icons.js";
import { api, getAuthState, openAuthModal, showToast } from "./auth.js";
import {
  Route,
  prepareScreen,
  activateScreen,
  deactivateScreen,
  setHeaderChrome,
  setRouteHash,
  parseRouteHash,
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
  return `<div class="my-game-stake"><span>投入 ${coinAmountHtml(stake.amount)} → 到账 ${coinAmountHtml(stake.payout)}</span> <b class="${cls}">${coinAmountHtml(sign + net)}</b></div>`;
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

export function archiveTone(g) {
  if (!g || g.status === "forfeited") return "flat";
  if (g.outcome === "win") return "win";
  if (g.outcome === "loss") return "loss";
  if (g.outcome === "draw") return "flat";
  const n = g.net ?? g.returnPpm;
  if (n > 0) return "win";
  if (n < 0) return "loss";
  return "flat";
}

export function archiveStamp(g) {
  if (!g) return "";
  if (g.status === "forfeited") return "弃";
  if (g.outcome === "win" || g.outcome === "loss" || g.outcome === "draw") {
    return { win: "胜", loss: "负", draw: "平" }[g.outcome];
  }
  const t = archiveTone(g);
  if (t === "win") return "盈";
  if (t === "loss") return "亏";
  return "平";
}

export function archiveHeroModel(stats, currentTab = "all") {
  const s = stats || {};
  const count = Number(s.count) || 0;
  const wins = Number(s.wins) || 0;
  const rate = count ? wins * 100 / count : null;
  const hasNet = s.net != null;
  const coinless = currentTab === "day" || currentTab === "puzzle";
  let heroKind = "rate";
  let heroLabel = currentTab === "pvp" ? "胜率" : "盈利率";
  let heroValue = rate == null ? "—" : rate.toFixed(1) + "%";
  let heroTone = "";
  if (hasNet) {
    heroKind = "net";
    heroLabel = "净盈亏";
    heroValue = signed(s.net);
    heroTone = tone(s.net);
  } else if (coinless) {
    heroKind = "best";
    heroLabel = "最佳收益";
    heroValue = fmtPct(s.best);
    heroTone = tone(s.best);
  }
  const rateLabel = currentTab === "pvp" ? "胜率" : currentTab === "all" ? "胜 / 盈利" : "盈利率";
  const thirdLabel = hasNet ? "盈利局数" : "均收益";
  const thirdValue = hasNet ? String(wins) : fmtPct(s.average);
  return {
    count, wins, rate, hasNet, heroKind, heroLabel, heroValue, heroTone,
    rateLabel, rateText: rate == null ? "—" : rate.toFixed(1) + "%",
    thirdLabel, thirdValue,
    winPct: count ? Math.max(0, Math.min(100, wins * 100 / count)) : 0,
    restPct: count ? Math.max(0, 100 - wins * 100 / count) : 0,
  };
}

export function archiveHeroHtml(stats, currentTab = "all") {
  const m = archiveHeroModel(stats, currentTab);
  const heroNum = m.heroKind === "net"
    ? coinAmountHtml(m.heroValue, { size: 22 })
    : escapeHtml(m.heroValue);
  return `<section class="ledger-hero ${m.heroTone}" aria-label="${escapeHtml(m.heroLabel)}">
    <div class="ledger-hero-top">
      <div class="ledger-hero-main">
        <span class="ledger-hero-kicker">${escapeHtml(m.heroLabel)}</span>
        <strong class="ledger-hero-num ${m.heroTone}">${heroNum}</strong>
      </div>
      <div class="ledger-hero-rate">
        <span class="ledger-hero-kicker">${escapeHtml(m.rateLabel)}</span>
        <b>${escapeHtml(m.rateText)}</b>
      </div>
    </div>
    <div class="ledger-ratio" role="img" aria-label="${escapeHtml(m.rateLabel)} ${escapeHtml(m.rateText)}">
      <span class="ledger-ratio-win" style="width:${m.winPct.toFixed(1)}%"></span>
      <span class="ledger-ratio-rest" style="width:${m.restPct.toFixed(1)}%"></span>
    </div>
    <div class="ledger-hero-metrics">
      <div><span>总局数</span><b>${m.count}</b></div>
      <div><span>${escapeHtml(m.rateLabel)}</span><b>${escapeHtml(m.rateText)}</b></div>
      <div><span>${escapeHtml(m.thirdLabel)}</span><b>${m.hasNet ? escapeHtml(m.thirdValue) : m.thirdValue}</b></div>
    </div>
  </section>`;
}

export function archiveRow(g) {
  const pvp = g.source === "pvp";
  const intra = g.source === "intraday";
  const forfeited = g.status === "forfeited";
  const mode = pvp ? (g.gameKind === "intraday" ? "分时对战" : "日 K 对战") : gameKindLabel(g.gameKind);
  const title = pvp ? (g.stockName || "对手") : (g.stockName || mode);
  const when = formatShanghaiDateTime(g.finishedAt);
  const rv = reviewButtonCopy(g.review);
  const action = pvp ? (g.owned ? "重看复盘" : "查看战报")
    : intra ? (forfeited ? "" : g.owned ? "重看复盘" : "查看分时")
    : rv?.label;
  const fill = g.source === "day" ? (g.fillMode === "same_close" ? "当日收盘" : "次日开盘") : "";
  const trades = g.tradeCount == null || forfeited ? "" : `成交 ${Number(g.tradeCount)} 笔`;
  const stake = g.stake ? `投入 ${coinAmountHtml(g.stake.amount)} → 到账 ${coinAmountHtml(g.stake.payout)}` : "";
  const retLine = g.net != null && g.returnPpm != null ? "收益率 " + fmtPct(g.returnPpm) : "";
  const metric = g.net == null ? fmtPct(g.returnPpm) : coinAmountHtml(signed(g.net), { size: 18 });
  const stamp = archiveStamp(g);
  const stripe = archiveTone(g);
  const metaBits = [
    `<span class="my-game-kind">${escapeHtml(mode).replace("韭币", coinLabelHtml())}</span>`,
    fill,
    trades,
  ].filter(Boolean);
  const detail = [stake, retLine].filter(Boolean).join(" · ");
  return `<article class="my-game-item is-${stripe}" data-source="${g.source}" data-id="${escapeHtml(g.gameId)}">
    <div class="my-game-main"><span class="my-game-stamp is-${stripe}" aria-hidden="true">${stamp}</span>
      <strong>${escapeHtml(title)} <span class="code">${escapeHtml(g.stockCode || "")}</span></strong>
      <b class="ret ${tone(g.net ?? g.returnPpm)}">${metric}</b></div>
    <div class="my-game-meta">${metaBits.join(" · ")}${forfeited ? " · 已放弃" : ""}</div>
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
    <div class="office-banner" aria-hidden="true"></div>
    <div class="archive-tabs" role="tablist" aria-label="玩法">
      ${Object.entries(tabs).map(([id,label])=>`<button type="button" role="tab" data-tab="${id}">${label}</button>`).join("")}
    </div>
    <div class="my-games-pvp-dossier pvp-dossier" id="myGamesPvpDossier" hidden></div>
    <div class="my-games-stats" id="myGamesStats"></div>
    <div class="my-games-filters">
      <button type="button" data-filter="starred">★ 收藏</button>
      <button type="button" data-filter="owned">已解锁</button>
      <select id="myGamesFillMode" aria-label="成交方式" class="my-games-select sketch-select">
        <option value="">全部成交方式</option><option value="next_open">次日开盘</option><option value="same_close">当日收盘</option>
      </select>
      <button type="button" id="myGamesRefreshBtn" aria-label="刷新">↻</button>
    </div>
    <div class="my-games-list" id="myGamesList" aria-live="polite"></div>
    <div class="archive-pager" hidden><button type="button" id="archivePrev">上一页</button>
      <span id="archivePage"></span><button type="button" id="archiveNext">下一页</button></div>
    <details class="my-games-blocks" id="myGamesPvpBlocks" hidden>
      <summary>我的屏蔽</summary>
      <div id="myGamesPvpBlockList"></div>
    </details>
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
    for (const id of ["myGamesList","myGamesStats","myGamesPvpDossier","myGamesPvpBlockList"]) el(id)?.replaceChildren();
    if (el("myGamesPvpBlocks")) el("myGamesPvpBlocks").hidden = true;
    if (screen.classList.contains("active")) hideMyGames();
  });
  return screen;
}

function applyTab(nextTab) {
  if (nextTab && Object.hasOwn(tabs, nextTab)) tab = nextTab;
}

export async function showMyGames({ resume = false, tab: nextTab, origin } = {}) {
  const auth = getAuthState();
  if (!auth.user) return openAuthModal("login");
  if (!resume) captureOrigin("my-games", origin ? { force: true, origin } : {});
  else setRouteHash(Route.HOME);
  prepareScreen(Route.MY_GAMES);
  if (!el("myGamesScreen")) mount();
  if (owner !== auth.user.id) {
    owner = auth.user.id;
    tab = "all";
    filter = "all";
    cursors = [""];
    el("myGamesFillMode").value = "";
  }
  if (nextTab) {
    applyTab(nextTab);
    filter = "all";
    cursors = [""];
    if (el("myGamesFillMode")) el("myGamesFillMode").value = "";
  }
  if (tab === "pvp" && (origin === "pvp-lobby" || parseRouteHash() === "pvp/history" || parseRouteHash() === "pvp")) {
    setRouteHash(Route.PVP_HISTORY);
  }
  activateScreen(Route.MY_GAMES);
  await loadPanel();
  if (el("myGamesScreen").classList.contains("active")) {
    el("myGamesScreen").querySelector(".my-games-wrap").scrollTop = resume ? returnY : 0;
  }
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
    returnY = el("myGamesScreen").querySelector(".my-games-wrap").scrollTop;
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

function renderBlocks(entries) {
  const wrap = el("myGamesPvpBlocks");
  const list = el("myGamesPvpBlockList");
  if (!wrap || !list) return;
  list.replaceChildren();
  if (!entries.length) {
    wrap.hidden = true;
    wrap.open = false;
    return;
  }
  wrap.hidden = false;
  wrap.querySelector("summary").textContent = `我的屏蔽 · ${entries.length}`;
  for (const row of entries) {
    const item = document.createElement("div");
    item.className = "pvp-block-item";
    const name = document.createElement("span");
    name.textContent = row.nickname || "对手";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "pvp-btn ctl ctl-secondary";
    button.dataset.ctlKind = "secondary";
    button.dataset.state = "default";
    button.innerHTML = '<span class="ctl-label">取消屏蔽</span>';
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const { pvpFetch } = await import("./pvp/transport.js");
        await pvpFetch(`/pvp/blocks/${encodeURIComponent(row.userId)}`, { method: "DELETE" });
        item.remove();
        const left = list.querySelectorAll(".pvp-block-item").length;
        if (!left) {
          wrap.hidden = true;
          wrap.open = false;
        } else {
          wrap.querySelector("summary").textContent = `我的屏蔽 · ${left}`;
        }
      } catch (err) {
        button.disabled = false;
        button.querySelector(".ctl-label").textContent = err.message || "没能取消";
      }
    });
    item.append(name, button);
    list.append(item);
  }
}

async function loadPvpExtras(token) {
  const dossier = el("myGamesPvpDossier");
  const blocks = el("myGamesPvpBlocks");
  if (!dossier || !blocks) return;
  if (tab !== "pvp") {
    dossier.hidden = true;
    dossier.replaceChildren();
    blocks.hidden = true;
    return;
  }
  try {
    const [{ pvpEnabled, pvpFetch }, battle] = await Promise.all([
      import("./pvp/transport.js"),
      import("./pvp/profile-battle.js"),
    ]);
    const on = await pvpEnabled();
    if (token !== version) return;
    if (!on) {
      dossier.hidden = true;
      blocks.hidden = true;
      return;
    }
    const auth = getAuthState().user;
    const [statsRes, blocksRes] = await Promise.all([
      pvpFetch("/me/pvp/stats"),
      pvpFetch("/pvp/blocks"),
    ]);
    if (token !== version) return;
    const stats = statsRes.data;
    battle.fillDossier(dossier, {
      nickname: auth?.nickname || "我",
      avatarId: auth?.avatarId || 1,
      avatarUrl: auth?.avatarUrl || null,
      avatarFrame: auth?.avatarFrame || null,
      avatarMedal: auth?.avatarMedal || null,
      title: stats?.title?.name || "散户一段",
      inPlacement: stats?.title?.inPlacement !== false,
      rating: stats?.rating,
      wins: stats?.wins || 0,
      losses: stats?.losses || 0,
      draws: stats?.draws || 0,
      winRate: stats?.winRate,
      empty: !stats || stats.empty,
    });
    renderBlocks(blocksRes.data?.entries || []);
  } catch {
    if (token !== version) return;
    dossier.hidden = true;
    blocks.hidden = true;
  }
}

async function loadPanel() {
  const token = ++version;
  const screen = el("myGamesScreen");
  const list = el("myGamesList");
  const stats = el("myGamesStats");
  const fill = el("myGamesFillMode");
  fill.hidden = tab !== "day";
  for (const b of screen.querySelectorAll("[data-tab]")) {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-selected", String(on));
  }
  for (const b of screen.querySelectorAll("[data-filter]")) b.setAttribute("aria-pressed",String(b.dataset.filter === filter));
  const pager = screen.querySelector(".archive-pager");
  pager.hidden = true;
  list.innerHTML = `<p class="my-games-loading">账本翻开中…</p>`;
  stats.replaceChildren();
  const extras = loadPvpExtras(token);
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
    stats.innerHTML = archiveHeroHtml(data.stats, tab);
    const emptyCopy = filter==="starred" ? "还没有收藏，点卡片上的星标即可收藏"
      : filter==="owned" ? "暂无已解锁复盘"
      : "这本账还是空白";
    list.innerHTML = data.items.map(archiveRow).join("") || `<p class="my-games-empty">${emptyCopy}</p>`;
    pager.hidden = !data.nextCursor && cursors.length === 1;
    el("archivePage").textContent = `第 ${cursors.length} 页`;
    el("archivePrev").disabled = cursors.length === 1;
    el("archiveNext").disabled = !data.nextCursor;
    const turn = () => { el("myGamesScreen").querySelector(".my-games-wrap").scrollTop = 0; loadPanel(); };
    el("archivePrev").onclick = () => { cursors.pop(); turn(); };
    el("archiveNext").onclick = () => { cursors.push(data.nextCursor); turn(); };
    await extras;
  } catch (err) {
    if (version === token) list.innerHTML = `<p class="my-games-empty">${escapeHtml(err.message || "战绩加载失败，请刷新")}</p>`;
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
