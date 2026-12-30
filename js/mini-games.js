import { emojiArtHtml } from "./emoji-art.js";
import { api, getAuthState, openAuthModal } from "./auth.js";
import { openCtlOverlay, closeCtlOverlay } from "./controls.js";
import { coinAmountHtml, escapeHtml } from "./unit-icons.js";
import { coinIconHtml } from "./icon-art.js";
import { refreshJiuCoinStatus } from "./jiu-coin.js";
import { MINI_COST, MINI_DAY_REROLL_COST, stocks, profiles, styleOf, endings, times, periodOf } from "../shared/miniGames.js";
import { endingArtSrc, resolveDayScene } from "./mini-day-art.js";
import { dayHudHtml, stampHtml } from "./mini-day-hud.js";
import { tapeChartHtml, tapeReviewHtml } from "./mini-day-tape.js";
const pct = (n) => (n > 0 ? "+" : "") + n.toFixed(2) + "%";
function chart(rows, extra = 0) {
  let bars = rows.slice(0, 20 + extra),
    lo = Math.min(...bars.map((b) => b[3])),
    hi = Math.max(...bars.map((b) => b[2])),
    vol = Math.max(...bars.map((b) => b[4]), 1);
  const y = (v) => 5 + (65 * (hi - v)) / (hi - lo || 1),
    step = 330 / (extra ? 25 : 20);
  return `<svg viewBox="0 0 340 100" preserveAspectRatio="none" role="img" aria-label="日K和成交量"><path d="M4 17H336M4 46H336M4 75H336" stroke="#e2d7c4" stroke-dasharray="3 3"/>${extra ? '<rect x="269" width="67" height="100" fill="#eab244" opacity=".15"/><path d="M269 0V100" stroke="#ab7643" stroke-dasharray="4 3"/>' : ""}${bars
    .map(([o, c, h, l, v], i) => {
      let x = 5 + (i + 0.5) * step,
        col = c >= o ? "#c34433" : "#308060";
      return `<g fill="${col}"><path d="M${x} ${y(l)}V${y(h)}" stroke="${col}" stroke-width="1.4"/><rect x="${x - step * 0.3}" y="${y(Math.max(o, c))}" width="${step * 0.6}" height="${Math.max(1.4, Math.abs(y(o) - y(c)))}"/><rect opacity=".48" x="${x - step * 0.3}" y="${97 - (18 * v) / vol}" width="${step * 0.6}" height="${(18 * v) / vol}"/></g>`;
    })
    .join("")}</svg>`;
}
const money = (n) => Math.round(n).toLocaleString("zh-CN");
const titles = { king: "谁是涨停王", day: "股神的一天" };
let host, session;
const $ = (id) => document.getElementById(id);
const button = (action, txt, style = "main") =>
  `<button type="button" class="mg-${style}" data-act="${action}">${txt}</button>`;
function hero(index, caption) {
  return `<div class="mg-hero"><img data-mascot="${index}" alt="">${stampHtml(caption)}</div>`;
}
function sceneHero(act, desc) {
  const src = resolveDayScene(act, desc);
  if (!src) return hero(1, "第 " + act + " 幕");
  return `<div class="mg-hero mg-scene"><img class="mg-scene-art" src="${src}" alt="">${stampHtml("第 " + act + " 幕")}</div>`;
}
function endingHero(index) {
  const src = endingArtSrc(index);
  if (!src) return hero(1, "收盘");
  return `<div class="mg-hero mg-ending"><img class="mg-ending-art" src="${src}" alt="">${stampHtml("收盘")}</div>`;
}
function takeDayPrev(s, d, phase) {
  const snap = { phase, i: d.i, wealth: d.wealth, mood: d.mood, job: d.job };
  if (s.hudSnap && s.hudSnap.phase === phase && s.hudSnap.i === d.i) return s.hudPrev || null;
  let prev = s.hudSnap || null;
  if (prev && phase === "story" && !(prev.phase === "story" && prev.i === d.i - 1)) prev = null;
  if (prev && phase === "done" && prev.phase !== "story") prev = null;
  s.hudPrev = prev;
  s.hudSnap = snap;
  return prev;
}
function albumHtml(book) {
  return (
    '<h2>结局图鉴</h2><div class="mg-book">' +
    endings
      .map(([name], i) => {
        if (book.includes(i)) {
          return `<figure class="found"><img src="${endingArtSrc(i)}" alt=""><figcaption>${name}</figcaption></figure>`;
        }
        return `<figure class="locked"><div class="mg-lock" aria-hidden="true"><span>未解锁</span></div><figcaption>未解锁 ${i + 1}</figcaption></figure>`;
      })
      .join("") +
    "</div>"
  );
}

// The release build renames HTML-referenced images. Reuse the resolved home
// artwork rather than guessing a filename that only exists in a checkout.
export function mountMiniArt(img, doc = document) {
  const level = img.dataset.mascot;
  const dark = doc.documentElement.dataset.theme === "dark";
  const themes = dark ? ["night", "day"] : ["day", "night"];
  const sources = themes.map(theme => doc.querySelector(`.art img.mascot-l${level}.${theme}`)?.src);
  sources.push(doc.querySelector("#homeLanes .ha-mascot img")?.src);
  const urls = [...new Set(sources.filter(Boolean))];
  function next() {
    if (urls.length) img.src = urls.shift();
    else {
      img.onerror = null;
      img.parentElement.hidden = true;
    }
  }
  img.onerror = next;
  next();
}
function stats(items) {
  return (
    '<div class="mg-stats">' +
    items.map(([label, value]) => `<div><small>${label}</small><b>${value}</b></div>`).join("") +
    "</div>"
  );
}
function stop() {
  if (session) clearInterval(session.timer);
}
function leave() {
  stop();
  session = null;
  if (host && !host.hidden) closeCtlOverlay(host);
}
function current(s) {
  return (
    s === session &&
    !host.hidden &&
    !host.classList.contains("is-leaving") &&
    s.uid === getAuthState().user?.id
  );
}
function render(s, html) {
  if (!current(s)) return;
  stop();
  $("mgWallet").innerHTML = s.data ? coinAmountHtml(s.data.balance) : "";
  $("mgContent").innerHTML = html;
  const img = $("mgContent").querySelector("img[data-mascot]");
  if (img) mountMiniArt(img);
  $("mgError").textContent = "";
  host.querySelector(".mg-paper").scrollTop = 0;
}
function mount() {
  host = document.createElement("div");
  host.id = "miniGames";
  host.hidden = true;
  host.className = "ctl-overlay";
  host.innerHTML = `<div class="mg-paper" role="dialog" aria-modal="true" aria-labelledby="mgTitle">
 <nav><button type="button" aria-label="关闭" data-act="leave">‹ 首页</button><strong id="mgTitle"></strong><span id="mgWallet"></span></nav>
 <p role="status" id="mgError"></p><div id="mgContent"></div></div>`;
  document.body.append(host);
  host.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (b) handle(b.dataset.act);
  });
  document.addEventListener("stockgame:auth-changed", () => {
    if (session && session.uid !== getAuthState().user?.id) leave();
  });
  host.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      leave();
    }
    if (e.key === "Tab") {
      const list = host.querySelectorAll("button:not(:disabled)");
      if (e.shiftKey && e.target === list[0]) {
        e.preventDefault();
        list[list.length - 1].focus();
      } else if (!e.shiftKey && e.target === list[list.length - 1]) {
        e.preventDefault();
        list[0].focus();
      }
    }
  });
}
function applyPool(s, pool) {
  if (s.kind !== "day" || !pool?.stocks?.length) return;
  s.stocks = pool.stocks.slice();
  s.rerolls = pool.rerolls || 0;
  s.nextCost = pool.nextCost || 0;
  if (!s.stocks.includes(s.stock)) s.stock = s.stocks[0];
}
const OPENING_ICON = "assets/mini-games/opening/";
const TIER_CLASS = { 稳健: "steady", 均衡: "balanced", 高波动: "volatile" };
const TIER_ICON = {
  稳健: "tier-steady.svg",
  均衡: "tier-balanced.svg",
  高波动: "tier-volatile.svg",
};
function openingIcon(file, cls = "") {
  return `<img class="${cls}" src="${OPENING_ICON}${file}" alt="">`;
}
function dayLedgerHtml(bookCount) {
  return (
    '<div class="mg-stats mg-ledger">' +
    `<div><span class="lab">${openingIcon("metric-capital.svg")}本金</span><b>100 万</b></div>` +
    `<div><span class="lab">${openingIcon("metric-choices.svg")}选择</span><b>10 次</b></div>` +
    `<div><span class="lab">${openingIcon("metric-gallery.svg")}图鉴</span><b>${bookCount}/${endings.length}</b></div>` +
    "</div>"
  );
}
// Small pen-and-wash sector marks, keyed to the same six families as scene art.
const sectorMarks = [
  '<path fill="#92b7b0" d="M10 10l23-1 1 24-24 1z"/><path fill="#fff0c9" d="M16 16l12-1v12l-12 1z"/><path d="M15 5v5m7-6v5m6-5v5M15 34v5m7-6v5m6-5v5M5 15h5m-6 7h6m-5 6h5m24-13h5m-5 7h6m-6 6h5"/>',
  '<path fill="#d99469" d="M5 30l1-9 6-2 5-9 12 1 5 9 5 2v8z"/><path fill="#e5efea" d="M14 19l4-7 10 1 3 6z"/><path d="M22 13v6"/><circle cx="13" cy="30" r="4"/><circle cx="32" cy="30" r="4"/>',
  '<path fill="#eed599" d="M7 14l24-1-2 14q-9 12-19 0z"/><path d="M31 16q14-2 6 8l-7 2M5 34q13 4 30-1M15 10q-4-3 0-6m7 6q4-3 0-6"/><path fill="#af6851" d="M14 20q1-5 5-1 6-5 5 1l-5 6z"/>',
  '<path fill="#aabcc4" d="M6 14q0-4 6-4l21 1q5 0 4 6l-1 15-29 1z"/><path d="M21 10V5M3 18v8m37-8v8M16 27h11"/><circle cx="21" cy="5" r="2" fill="#da7958"/><circle cx="15" cy="20" r="2"/><circle cx="28" cy="20" r="2"/>',
  '<path fill="#a9bd79" d="M21 27Q5 27 5 11q14-1 16 16zm1-6Q20 5 38 5q0 16-16 16z"/><path d="M21 36q-1-18 9-24m-9 15-9-9M7 37q13-6 28-1"/>',
  '<path fill="#a3bec9" d="M4 23l36-3-7 12-21 1z"/><path fill="#edcc92" d="M13 22v-9h16l2 8z"/><path d="M19 13V6h5v6m-7 5h1m5 0h2M4 36q4-4 9 0t9 0 9 0 9 0"/>',
];
function sectorMark(id) {
  return `<svg aria-hidden="true" viewBox="0 0 44 44" width="39" height="39" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${sectorMarks[profiles[id][3]]}</svg>`;
}
function stockCard(s, id) {
  const [name, sector] = stocks[id];
  const style = styleOf(id);
  const selected = s.stock === id;
  return `<button type="button" class="mg-stock ${TIER_CLASS[style]}${selected ? " is-selected" : ""}" data-act="stock${id}" aria-pressed="${selected}">
    <i class="band" aria-hidden="true"></i>
    ${openingIcon("badge-selected-stamp.svg", "sel-stamp")}
    ${sectorMark(id)}<span class="name">${name}</span>
    <span class="sector">${sector}</span>
    <span class="pill">${openingIcon(TIER_ICON[style])}${style}</span>
  </button>`;
}
function rerollButton(s) {
  if (s.rerolls) {
    return `<button type="button" class="mg-reroll is-paid" data-act="shuffle">${openingIcon("icon-refresh.svg", "ico")}<span>换一批</span><span class="cost">${MINI_DAY_REROLL_COST}${coinIconHtml({ size: 16 })}</span></button>`;
  }
  return `<button type="button" class="mg-reroll is-free" data-act="shuffle">${openingIcon("icon-refresh.svg", "ico")}<span>换一批</span><span class="free-tag">免费</span><span class="corner" aria-hidden="true">首免</span></button>`;
}
function stockPicker(s) {
  if (!s.stocks.length || !stocks[s.stock]) return "<p>正在发放本批标的…</p>";
  const style = styleOf(s.stock);
  const pos = Math.max(0, s.stocks.indexOf(s.stock));
  return `<div class="mg-pick-head"><b>选一只底仓股</b>${rerollButton(s)}</div>
    <div class="mg-trio">${s.stocks.map((id) => stockCard(s, id)).join("")}</div>
    <div class="mg-preview mg-spot ${TIER_CLASS[style]} pos-${pos}">
      <i class="tape" aria-hidden="true"></i>
      ${openingIcon("icon-spotlight.svg", "horn")}
      <span class="label"><span>今日</span><span>看点</span></span>
      <span class="text"><b>${stocks[s.stock][2]}</b><small>${stocks[s.stock][0]} · <i>${style}</i></small></span>
      <small class="fic">虚构标的</small>
    </div>`;
}
export async function openMiniGame(kind) {
  const user = getAuthState().user;
  if (!user) return openAuthModal("login");
  if (!host) mount();
  if (!host.hidden && !host.classList.contains("is-leaving")) return;
  const s = (session = {
    kind,
    uid: user.id,
    busy: false,
    timed: true,
    stocks: [],
    stock: 0,
    rerolls: 0,
    nextCost: 0,
    key: crypto.randomUUID(),
  });
  host.classList.toggle("mg-king", kind === "king");
  host.classList.toggle("mg-day", kind === "day");
  $("mgTitle").textContent = titles[kind];
  host.removeAttribute("aria-busy");
  openCtlOverlay(host);
  render(s, "正在读取战绩…");
  await request(s, kind, null);
}
async function request(s, path, body, resuming = false) {
  if (s.busy || !current(s)) return;
  stop();
  s.busy = true;
  host.setAttribute("aria-busy", "true");
  $("mgError").textContent = "";
  try {
    const { data } = await api("/mini-games/" + path, body ? { method: "POST", body } : {});
    if (data.charged) refreshJiuCoinStatus().catch(() => {});
    if (!current(s)) return;
    s.retry = null;
    s.data = data;
    applyPool(s, data.pool);
    if (!body && data.game && !resuming) {
      render(
        s,
        hero(s.kind === "king" ? 3 : 1, "上次未完") +
          `<h2>接着上次的进度玩？</h2><p>已付入场费，继续本局不再扣币。</p>` +
          button("resume", "继续本局"),
      );
    } else if (!data.game) intro(s);
    else {
      s.justReacted = Boolean(body?.reaction);
      draw(s);
    }
  } catch (e) {
    if (!current(s)) return;
    s.retry = { path, body };
    render(
      s,
      `<h2>本次操作未完成</h2><p>${escapeHtml(e.message || "网络暂时不稳定")}</p>` +
        button("retry", "重新确认进度") +
        button("leave", "返回首页", "plain"),
    );
  } finally {
    s.busy = false;
    if (s === session) host.removeAttribute("aria-busy");
  }
}
async function reroll(s) {
  if (s.busy || !current(s) || s.kind !== "day") return;
  if (s.nextCost && s.data.balance < s.nextCost) {
    intro(s);
    $("mgError").innerHTML = "余额不足，还差 " + coinAmountHtml(s.nextCost - s.data.balance);
    return;
  }
  stop();
  s.busy = true;
  host.setAttribute("aria-busy", "true");
  $("mgError").textContent = "";
  try {
    const { data } = await api("/mini-games/day/reroll", {
      method: "POST",
      body: { rerolls: s.rerolls || 0 },
    });
    if (data.charged) refreshJiuCoinStatus().catch(() => {});
    if (!current(s)) return;
    s.data = { ...s.data, ...data };
    applyPool(s, data.pool);
    intro(s);
  } catch (e) {
    if (!current(s)) return;
    intro(s);
    const msg = e.status === 402 ? "余额不足，这次没有扣费" : e.message || "换一批没有完成";
    $("mgError").textContent = msg;
  } finally {
    s.busy = false;
    if (s === session) host.removeAttribute("aria-busy");
  }
}
function intro(s) {
  if (s.kind === "king") return kingStart(s);
  render(s, hero(1, "打工实录") + dayLedgerHtml(s.data.book.length) +
    "<p>50 万现金，50 万底仓。今天新买的股票，明天才能卖。</p>" +
    stockPicker(s) + button("confirm", "开一局 · " + coinAmountHtml(MINI_COST.day)) +
    button("album", "结局图鉴 ›", "plain"));
}
function confirmPlay(s) {
  const k = s.kind === "king",
    price = MINI_COST[s.kind];
  const enough = s.data.balance >= price;
  render(
    s,
    hero(k ? 3 : 1, "入场确认") +
      `<h2>${k ? (s.timed ? "15 秒挑战" : "不限时慢玩") : stocks[s.stock][0]}</h2>
 <p>本局花费 ${coinAmountHtml(price)}，${enough ? "扣费后剩余 " + coinAmountHtml(s.data.balance - price) : "当前余额不足"}。</p>
 <p>离开后可继续本局，不重复扣费。${k && s.timed ? "限时题退出后仍会计时。" : ""}</p>` +
      (enough ? button("pay", "确认支付 " + coinAmountHtml(price) + " 并开局") : "") +
      button("intro", "返回选择", "plain"),
  );
}
function step(s, choice) {
  const g = s.data.game;
  return request(s, g.id + "/step", {
    revision: g.revision,
    ...(choice === "next" ? { action: "next" } : { choice }),
  });
}
function handle(action) {
  const s = session;
  if (!s) return;
  if (action === "leave") return leave();
  if (!current(s) || s.busy) return;
  if (action === "retry") return request(s, s.retry.path, s.retry.body);
  if (action === "resume") return request(s, s.kind, null, true);
  if (action === "intro") return intro(s);
  if (action === "again") {
    s.key = crypto.randomUUID();
    s.stocks = [];
    s.stock = 0;
    s.rerolls = 0;
    s.hudSnap = s.hudPrev = null;
    return request(s, s.kind, null);
  }
  if (["hideScreen", "answer", "mute"].includes(action)) {
    const g = s.data.game;
    if (!g?.day?.event) return;
    return request(s, g.id + "/step", { revision: g.revision, reaction: action });
  }
  if (action === "shuffle") return reroll(s);
  if (action.startsWith("stock")) {
    const id = Number(action.slice(5));
    if (!s.stocks.includes(id)) return;
    s.stock = id;
    return intro(s);
  }
  if (action.startsWith("mode")) {
    s.timed = action === "mode0";
    return intro(s);
  }
  if (action === "confirm") return confirmPlay(s);
  if (action === "pay")
    return request(s, s.kind + "/start", {
      key: s.key,
      price: MINI_COST[s.kind],
      stock: s.stock,
      timed: s.timed,
    });
  if (action === "rules")
    return render(
      s,
      hero(3, "计分规则") +
        "<h2>连中有加分</h2><p>答对得 100 分，连续答对每关再加 20 分，最高 180 分。答错或超时断连。按第五天收盘价对比题面最后一天收盘价排名。</p><p>图表独立缩放，来自 2026 年 12 月历史行情，非实盘。</p>" +
        button("intro", "知道了"),
    );
  if (action === "album")
    return render(
      s,
      albumHtml(s.data.book) + button(s.data.game?.phase === "done" ? "result" : "intro", "返回"),
    );
  if (action === "result") return draw(s);
  const game = s.data?.game;
  if (action === "compare" && game?.phase === "pick") {
    s.compare = !s.compare;
    return pickCards(s, game);
  }
  if (game?.phase === "reveal") {
    if (action === "replay") return playKing(s, game);
    if (/^day[1-5]$/.test(action)) {
      stop();
      return showKingDay(game, Number(action.at(-1)));
    }
    if (action === "next") return step(s, "next");
  }
  if (action.startsWith("pick")) return step(s, Number(action.slice(4)));
}
const letters = "ABC";
const kingBadge = (i) => `<b class="king-badge k${i}">${letters[i]}</b>`;
function kingStart(s) {
  const icons = [
    '<path d="M17 3L5 17h8l-2 10 13-15h-9z" fill="#e5b452"/>',
    '<path d="M4 8h17v9Q12 29 4 17z" fill="#edae80"/><path d="M21 10q12 0 0 7M3 24h21M8 5l1-3m5 3 1-3"/>',
  ];
  const modes = ["15 秒挑战", "不限时慢玩"]
    .map(
      (title, i) =>
        `<button data-act="mode${i}" aria-pressed="${s.timed === (i === 0)}">
      <svg width="29" height="29" viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${icons[i]}</svg>
      ${title}<small>${i ? "慢慢看量价" : "每关倒计时"}</small></button>`,
    )
    .join("");
  render(
    s,
    hero(3, "看盘识股") +
      `<div class="mg-row king-record"><span>5 关 · 96 组历史行情</span><strong>最高 ${s.data.best} 分</strong></div>
    <h2>看 20 天，猜后 5 天</h2>
    <p>选累计涨幅最高的一只。都下跌时，跌得最少也算赢。</p>
    <div class="mg-modes">${modes}</div>` +
      button("confirm", "开一局 · " + coinAmountHtml(MINI_COST.king)) +
      `<div class="mg-row"><small>答对 +100 · 连中每关再加 20</small>${button("rules", "计分规则 ›", "plain")}</div>`,
  );
}

// A shared percentage axis, always restricted to the twenty visible closes.
export function kingComparison(bars) {
  const lines = bars.map((rows) => rows.slice(0, 20).map((b) => 100 * (b[1] / rows[0][1] - 1)));
  const values = lines.flat();
  const lo = Math.min(-1, ...values),
    hi = Math.max(1, ...values);
  const y = (v) => (12 + ((hi - v) * 130) / (hi - lo)).toFixed(2);
  const paths = lines
    .map(
      (line, i) =>
        `<polyline class="k${i}" points="${line.map((v, j) => 8 + 15 * j + "," + y(v)).join(" ")}"
      stroke="currentColor" fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-dasharray="${["none", "7 3", "2 2"][i]}"/>`,
    )
    .join("");
  return (
    `<div class="king-plot"><small>首日收盘 = 0% · 同尺度比较</small>
    <svg viewBox="0 0 338 165" role="img" aria-label="三只股票近二十日累计涨跌幅">
      <path d="M8 12H295 M8 142H295 M8 ${y(0)}H295" stroke="currentColor" opacity=".28" stroke-dasharray="4 3"/>
      <g fill="currentColor" font-size="10"><text x="337" text-anchor="end" y="15">${hi.toFixed(1)}%</text>
      <text x="337" text-anchor="end" y="145">${lo.toFixed(1)}%</text><text x="8" y="161">第 1 天</text><text x="262" y="161">第 20 天</text></g>
      ${paths}</svg></div>` +
    lines
      .map((line, i) =>
        button(
          "pick" + i,
          `<span class="mg-row">${kingBadge(i)}<span class="king-line k${i}"></span><strong>${pct(line.at(-1))}</strong><small>选这只 ›</small></span>`,
          "pick",
        ),
      )
      .join("")
  );
}
function pickCards(s, g) {
  const toggle = $("mgCompare");
  toggle.setAttribute("aria-pressed", String(s.compare));
  toggle.textContent = s.compare ? "看日 K" : "同轴对比";
  $("mgCards").innerHTML = s.compare
    ? kingComparison(g.bars)
    : g.bars
        .map((b, i) =>
          button(
            "pick" + i,
            `<span class="mg-row">${kingBadge(i)}<small>选这只 ›</small></span>${chart(b)}`,
            "pick",
          ),
        )
        .join("");
}
function draw(s) {
  const g = s.data.game;
  if (g.phase === "story") return story(s, g.day);
  if (g.phase === "done") return finish(s, g);
  if (g.phase === "reveal") return reveal(s, g);
  const deadline = performance.now() + g.left;
  const rounds = Array.from({ length: 5 }, (_, i) => `<i class="${i <= g.round ? "on" : ""}"></i>`).join("");
  render(
    s,
    `<div class="mg-row king-status">第 ${g.round + 1} 关<span class="king-rounds">${rounds}</span><b>${g.score} 分</b>
    <strong id="mgClock">${g.timed ? Math.ceil(g.left / 1000) + " 秒" : "慢玩"}</strong></div>
    ${g.timed ? '<div class="mg-track"><i id="mgBar"></i></div>' : ""}
    <div class="mg-row king-question"><h2>后 5 天，谁涨得最多？</h2><button id="mgCompare" data-act="compare"></button></div>
    <div id="mgCards"></div><div class="mg-row"><small>近 20 个交易日 · 独立 K 线 / 同轴涨跌幅</small>${button("pick-1", "跳过", "plain")}</div>`,
  );
  s.compare = false;
  pickCards(s, g);
  if (g.timed) {
    const tick = () => {
      if (!current(s)) return clearInterval(s.timer);
      const ms = Math.max(0, deadline - performance.now());
      $("mgClock").textContent = Math.ceil(ms / 1000) + " 秒";
      $("mgBar").style.transform = "scaleX(" + ms / 15000 + ")";
      $("mgClock").classList.toggle("urgent", ms <= 5000);
      if (!ms && !s.busy) step(s, -1);
    };
    s.timer = setInterval(tick, 100);
    tick();
  }
}

export function kingFrame(q, day) {
  return q.p.map(({ n, b }, i) => ({
    name: n,
    bars: b,
    i,
    change: 100 * (b[19 + day][1] / b[19][1] - 1),
  }));
}
function showKingDay(g, day) {
  const { pick, win, gain } = g.answer;
  const final = day === 5;
  const frame = kingFrame(g.question, day);
  const leader = Math.max(...frame.map((row) => row.change));
  $("mgPicks").innerHTML = frame
    .map(({ name, bars, i, change }) => {
      const first = final ? i === win : change === leader;
      return `<div class="mg-pick ${first ? "winner" : ""} ${pick === i ? "king-mine" : ""}">
      <div class="mg-row">${kingBadge(i)}<b>${escapeHtml(name)}</b>
      <small>${i === pick ? "我选 " : ""}${first ? (final ? "★ 第一" : "领先") : ""}</small>
      <strong class="${change >= 0 ? "rise" : "fall"}">${pct(change)}</strong></div>${chart(bars, day)}</div>`;
    })
    .join("");
  const combo = gain > 100 ? (gain - 100) / 20 + 1 + " 连中" : "猜中了";
  $("mgVerdict").textContent = final
    ? gain
      ? combo + "　+" + gain + " 分"
      : pick < 0
        ? "本关未选"
        : "未命中"
    : "第 " + day + " 天";
  $("mgVerdict").classList.toggle("hit", final && gain > 0);
  $("mgDays")
    .querySelectorAll("button")
    .forEach((b, i) => b.setAttribute("aria-pressed", String(i === day - 1)));
  $("mgGap").textContent =
    pick < 0
      ? "本关 +0 分"
      : leader === frame[pick].change
        ? final
          ? "我的选择夺冠"
          : "我的选择领先"
        : "落后 " + (leader - frame[pick].change).toFixed(2) + " 个百分点";
}
function playKing(s, g) {
  stop();
  let n = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 5 : 1;
  showKingDay(g, n);
  if (n < 5)
    s.timer = setInterval(() => {
      if (!current(s)) return clearInterval(s.timer);
      showKingDay(g, ++n);
      if (n === 5) stop();
    }, 390);
}
function reveal(s, g) {
  const q = g.question;
  render(
    s,
    `<div class="mg-row"><b>第 ${g.round + 1} 关</b><small>${escapeHtml(q.date)} → ${escapeHtml(q.end)}</small></div>
    <div class="mg-row king-question"><h2 id="mgVerdict" aria-live="polite"></h2><small id="mgGap"></small></div>
    <div id="mgPicks"></div>
    <div class="mg-row king-controls"><div id="mgDays" role="group" aria-label="揭晓日">
    ${[1, 2, 3, 4, 5].map((i) => `<button data-act="day${i}" aria-label="第 ${i} 天">${i}</button>`).join("")}</div>
    ${button("replay", "↻ 重播", "plain")}</div>
    <div id="mgNext">${button("next", g.round === 4 ? "看成绩单" : "下一关 ›")}</div>`,
  );
  playKing(s, g);
}
export function kingSummary(g, best) {
  let run = 0,
    longest = 0;
  const right = g.history.filter((h) => h.gain).length;
  const log = g.history
    .map((h, i) => {
      run = h.gain ? run + 1 : 0;
      longest = Math.max(longest, run);
      return `<div class="mg-row mg-log"><b>${i + 1}</b>
      <span>${h.pick < 0 ? "跳过" : escapeHtml(h.names[h.pick])}
      <small>${h.gain ? "选中第一" : "第一 · " + escapeHtml(h.names[h.win])}　${pct(h.change)}</small></span>
      <strong>${h.gain ? "+" + h.gain : "—"}</strong></div>`;
    })
    .join("");
  return (
    hero(right >= 3 ? 1 : 2, "收盘") +
    `<div class="mg-row king-title"><h2>${["反向明灯", "再看两眼", "盘感初醒", "眼光有点毒", "民间高手", "涨停王"][right]}</h2><strong>${g.score} 分</strong></div>` +
    stats([
      ["答对", right + "/5"],
      ["最长连中", longest + " 关"],
      ["最高分", best],
    ]) +
    log
  );
}
function timeBadgeHtml(time) {
  const period = periodOf(time);
  return `<span class="time-badge time-badge--${period.key}">${escapeHtml(time)}</span>`;
}
function epilogueHtml(d) {
  const epi = d.epilogue;
  if (!epi?.beats?.length) return "";
  return (
    `<section class="mg-epilogue">
      <div class="scene-headline"><span class="time-badge time-badge--after">15:00+</span><h2 class="scene-title">收盘之后</h2><b class="mg-closed">已闭市</b></div>` +
    epi.beats
      .map(
        (beat) =>
          `<p class="mg-beat"><time>${escapeHtml(beat.time)}</time><span>${escapeHtml(beat.text)}</span></p>`,
      )
      .join("") +
    `<blockquote class="mg-monologue"><small>今日复盘独白</small>${escapeHtml(epi.monologue)}</blockquote>
    </section>`
  );
}
function daySticker(d) {
  return d.sticker ? `<span class="day-sticker">${emojiArtHtml("cm-" + d.sticker, {size: 30})}</span>` : "";
}
function interruption(d) {
  if (d.impact) return `<span class="day-impact" role="status">${escapeHtml(d.impact)}</span>`;
  if (!d.event) return "";
  const boss = d.event.kind === "boss";
  const actions = boss ? button("hideScreen","切回周报","quick") :
    button("answer","接听","quick") + button("mute","静音","quick");
  return `<div class="day-alert" role="group" aria-label="突发事件">
    ${emojiArtHtml(boss ? "cm-book" : "cm-phone", {size: 24})}
    <strong>${boss ? "老板来了！" : "老王来电"}</strong><time></time>${actions}
  </div>`;
}
function story(s, d) {
  const name = stocks[d.stock][0];
  const last = d.notes.at(-1);
  const stickerChoice = d.i === 8 ? 2 : 0;
  render(s, `<section class="day-story">
    <div class="mg-row day-quote"><strong>${name}</strong><span>${periodOf(times[d.i]).name}</span>
      <small>${d.i+1} / ${times.length}</small>
    </div>
    <div class="day-frame">${sceneHero(d.i + 1, d.desc)}${daySticker(d)}
      ${interruption(d)}
      ${last?.shares && !d.event && !d.impact ? `<b class="day-fill">${last.shares > 0 ? "买入" : "卖出"} ${money(Math.abs(last.shares))} 股</b>` : ""}
    </div>
    ${tapeChartHtml(d.tape)}
    <div class="scene-headline">${timeBadgeHtml(times[d.i])}<h2 class="scene-title">${escapeHtml(d.title)}</h2></div>
    ${last ? `<p class="day-result">↳ ${escapeHtml(last.result)}</p>` : ""}
    <p>${escapeHtml(d.desc)}</p>
    <div class="day-actions">${d.options.map((label, i) =>
      button("pick" + i, `<b>${"ABC"[i]}</b>${escapeHtml(label)}${i === stickerChoice ? daySticker(d) : ""}`, "option")).join("")}</div>
    <footer>
      ${dayHudHtml(d, takeDayPrev(s, d, "story"))}
      <small>持仓 ${money(d.old + d.fresh)} 股 · 可卖 ${money(d.old)} 股 · 现金 ${money(d.cash)}</small>
    </footer>
  </section>`);
  if (d.i === 2 && d.impact && s.justReacted) {
    $("mgContent").querySelector(".mg-tape")?.classList.add("day-switched");
  }
  const alert = $("mgContent").querySelector(".day-alert");
  if (!alert) return;
  const until = performance.now() + d.event.left;
  const tick = () => {
    const left = Math.ceil((until - performance.now()) / 1000);
    if (left <= 0) {
      alert.remove();
      clearInterval(s.timer);
    } else alert.querySelector("time").textContent = left + "s";
  };
  s.timer = setInterval(tick, 200);
  tick();
}
function finish(s, g) {
  let html;
  if (g.day) {
    const d = g.day,
      [name, copy] = endings[g.ending];
    html =
      endingHero(g.ending) +
      (d.notes.at(-1)?.badge ? `<div class="day-badge">${daySticker(d)}<strong>${escapeHtml(d.notes.at(-1).badge)}</strong>${escapeHtml(d.notes.at(-1).result)}</div>` : "") +

      `<h2>${name}</h2><p>${copy}</p>
  <small>${stocks[d.stock][0]} · 收盘 ${d.price} 元 · 持仓 ${money(d.old + d.fresh)} 股</small>` +
      dayHudHtml(d, takeDayPrev(s, d, "done"), { ending: true }) +
      tapeReviewHtml(d.tape) +
      (d.investigation ? `<p class="mg-event">调查支线 · ${escapeHtml(d.investigation)}</p>` : "") +
      epilogueHtml(d) +
      button("album", `结局图鉴 ${s.data.book.length}/${endings.length}`, "plain") +
      "<details><summary>今天的流水账</summary>" +
      d.notes
        .map((o, i) => `<p><b>${times[i]}　${escapeHtml(o.label)}</b><br>${escapeHtml(o.result)}${o.reaction ? "<br>" + escapeHtml(o.reaction) : ""}</p>`)
        .join("") +
      "</details>";
  } else {
    html = kingSummary(g, s.data.best);
  }
  render(s, html + button("again", "再来一局") + button("leave", "返回首页", "plain"));
}
