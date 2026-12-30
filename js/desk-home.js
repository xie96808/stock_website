import { mountMachine } from "./office-scenes.js";
import { api, getAuthState, openAuthModal } from "./auth.js";
import { coinAmountHtml, escapeHtml } from "./unit-icons.js";
import { refreshJiuCoinStatus } from "./jiu-coin.js";
import { openCtlOverlay, closeCtlOverlay } from "./controls.js";
import { icon, paint } from "./desk-art.js";

const $ = (id) => document.getElementById(id);
const uid = () => getAuthState().user?.id;
const route = "/me/desk";
const art = "assets/desk/office.webp";
const spots = [
  // Centres and hit areas in the source drawing, never device pixels.
  ["practice", "练习", 153, 306, 227, 135],
  ["rank", "排行", 296, 149, 161, 158],
  ["daily", "每日挑战", 448, 225, 145, 150],
  ["check", "签到", 598, 290, 129, 166],
  ["weather", "", 803, 315, 211, 302, "换天气"],
  ["wheel", "转盘", 114, 548, 214, 232],
  ["cat", "", 372, 659, 277, 285, "摸摸猫"],
  ["screen", "", 714, 654, 370, 218, "放大模拟账户"],
  ["ach", "成就", 879, 782, 124, 139],
  ["plant", "", 83, 916, 148, 222, "浇水"],
  ["cup", "", 247, 949, 133, 134, "喝咖啡"],
  ["phone", "", 208, 1071, 140, 123, "好友约战"],
  ["wood", "", 694, 938, 190, 133, "敲木鱼"],
  ["records", "战绩", 419, 949, 174, 103],
  ["arcade", "摸鱼时间", 136, 1244, 246, 243],
  ["pvp", "双人对战", 723, 1258, 372, 236],
  ["dress", "工位装扮", 237, 1582, 410, 141],
  ["shop", "商店", 702, 1582, 405, 141],
];
function spot([key, text, x, y, w, h, title]) {
  return `<button type="button" data-spot="${key}" title="${title || text}" aria-label="${title || text}" style="left:${(100 * x) / 941}%;top:${(100 * y) / 1672}%;width:${(100 * w) / 941}%;height:${(100 * h) / 1672}%">${text ? `<span>${text}</span>` : ""}</button>`;
}
// The background excludes the broker prefix, customer number and all original monetary values.
// The same fixed viewBox is used in the room, the wardrobe and the zoomed view.
const accountCard = (panel, fit = "xMidYMid meet") => `<svg class="desk-quote" preserveAspectRatio="${fit}" viewBox="0 0 1264 1174" role="img" aria-label="猫猫证券模拟持仓">
  <image href="assets/desk/holdings.png" width="1264" height="1174"/>
  <text x="194" y="253" font-size="55" fill="#303030">猫猫</text>
  <rect x="620" y="207" width="81" height="50" fill="#f5f6fc"/>
  <text x="620" y="246" font-size="40" font-weight="600" fill="#4964bd">猫猫</text>
  <text x="331" y="321" font-size="43" fill="#999" textLength="269" lengthAdjust="spacingAndGlyphs">0000****8888</text>
  <g font-family="APNum, sans-serif" font-weight="550" font-size="65" fill="#303030">
    <text x="70" y="578">${panel.total}</text>
    <text x="700" y="578" fill="#d6403a">${panel.float}</text>
    <text x="70" y="819">${panel.mv}</text>
    <text x="700" y="819" fill="#d6403a">${panel.day}<tspan dx="15" font-size="45">${panel.dayPct}</tspan></text>
  </g>
</svg>`;

// Replace this single local clip when the final wooden-fish recording is ready.
const taps = [];
let nextTap = 0;
function knock(room, button) {
  try {
    const audio = (taps[nextTap] ??= new Audio("assets/sfx/wood-knock.mp3"));
    nextTap = (nextTap + 1) % 5;
    audio.currentTime = 0;
    audio.volume = 0.48;
    audio.playbackRate = 0.94 + Math.random() * 0.12;
    audio.play().catch(() => {});
  } catch {
    /* Sound is optional, including in muted WebViews. */
  }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mallet = room.querySelector(".desk-mallet");
  if (!reduced) {
    mallet.getAnimations?.().forEach((anim) => anim.cancel());
    mallet.animate?.([{ rotate: "0deg" }, { rotate: "-32deg", offset: 0.34 }, { rotate: "0deg" }], {
      duration: 220,
    });
  }
  const plus = document.createElement("i");
  plus.textContent = "+1";
  plus.className = "desk-fx desk-merit";
  plus.setAttribute("aria-hidden", "true");
  plus.style.left =
    parseFloat(button.style.left) + ((room.querySelectorAll(".desk-merit").length % 3) - 1) * 6 + "%";
  plus.style.top = button.style.top;
  room.append(plus);
  setTimeout(() => plus.remove(), 900);
}

function flash(event) {
  const target = event.target.closest("button");
  if (!target || target.disabled) return;
  if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
  if (target.dataset.spot === "wood") {
    target
      .closest(".desk-room")
      .querySelector(".desk-wood")
      ?.animate?.([{ filter: "brightness(1.8) drop-shadow(0 0 6px white)" }, { filter: "brightness(1)" }], {
        duration: 145,
      });
    return;
  }
  target.animate?.(
    [
      { filter: "brightness(1.85) drop-shadow(0 0 5px white)", backgroundColor: "rgba(255,255,255,.38)" },
      { filter: "none" },
    ],
    { duration: 185, easing: "ease-out" },
  );
}
function artwork(holdings) {
  return `<img src="${art}" class="desk-bg" alt=""><div class="desk-ink"></div>
    <div class="desk-monitor" aria-hidden="true">${holdings}</div>`;
}
function button(key, label, primary = false) {
  return `<button type="button" data-do="${key}" class="ctl ctl-${primary ? "primary" : "secondary"}"><span class="ctl-label">${label}</span></button>`;
}
function outfit(state, choices) {
  return state.catalog.map((g, i) =>
    Math.max(
      0,
      g.items.findIndex((it) => it.id === choices[i]),
    ),
  );
}
function newBill(state, choices) {
  return state.catalog
    .map((g, i) => g.items.find((it) => it.id === choices[i]))
    .filter((it) => it.price && !state.owned.includes(it.id));
}

export async function initDesk(lanes, panel) {
  const holdings = accountCard(panel, "none");
  const image = new Image();
  image.src = art;
  await image.decode();
  if (!lanes.isConnected || lanes.querySelector(".desk-room")) return;
  if (getComputedStyle(lanes).getPropertyValue("--desk-ready").trim() !== "1") return;
  const room = document.createElement("div");
  room.className = "desk-room";
  room.innerHTML = artwork(holdings) + spots.map(spot).join("") + '<span class="desk-say" role="status" hidden></span>';
  const overlay = document.createElement("div");
  overlay.className = "desk-overlay ctl-overlay";
  overlay.hidden = true;
  overlay.innerHTML =
    '<section class="desk-sheet ctl-panel" role="dialog" aria-modal="true" aria-labelledby="deskTitle"><header><strong id="deskTitle"></strong><button type="button" class="office-cross" data-do="close" aria-label="关闭"></button></header><div class="desk-body"></div></section>';
  document.body.append(overlay);
  for (const root of [room, overlay]) {
    root.addEventListener("pointerdown", flash, true);
    root.addEventListener("keydown", flash, true);
  }
  const body = overlay.querySelector(".desk-body");
  const pop = room.querySelector(".desk-say");
  const hit = (key) => room.querySelector('[data-spot="' + key + '"]');
  const mini = $("miniEntries");
  const foot = lanes.querySelector(".ha-foot");
  const anchor = document.createComment("desk-foot");
  const go = lanes.querySelector(".ha-go-row");
  // Reuse the split button itself so guest/restore/stake and bounce behaviour stay identical.
  room.append(go);
  lanes.prepend(room);
  lanes.classList.add("desk-active");

  let mode = "",
    account,
    epoch = 0,
    state = null,
    choices = [],
    tab = 1,
    busy = false,
    sayTimer,
    temporarySky;
  function say(message) {
    clearTimeout(sayTimer);
    pop.textContent = message;
    pop.hidden = false;
    sayTimer = setTimeout(() => (pop.hidden = true), 2350);
  }
  function apply() {
    const ids = state ? outfit(state, state.choices) : [0, 0, 0, 0, 0];
    if (temporarySky != null) ids[0] = temporarySky;
    paint(room, ids);
  }
  function close() {
    if (busy) return;
    if (mode === "arcade" && foot) anchor.replaceWith(foot);
    mode = "";
    return closeCtlOverlay(overlay);
  }
  function open(next, title, content) {
    if (mode === "arcade") close();
    mode = next;
    overlay.classList.toggle("os-arcade", next === "arcade");
    overlay.classList.toggle("desk-picture", next === "account");
    overlay.querySelector(".desk-sheet").setAttribute("aria-labelledby",next==="arcade"?"machineTitle":"deskTitle");
    $("deskTitle").textContent = title;
    body.innerHTML = content;
    overlay.querySelector(".desk-sheet").scrollTop = 0;
    openCtlOverlay(overlay);
  }
  async function load(edit = false) {
    const id = uid(),
      request = ++epoch;
    if (!id) return;
    try {
      const { data } = await api(route);
      if (request !== epoch || uid() !== id) return;
      state = data;
      apply();
      if (edit && mode === "loading") {
        choices = [...state.choices];
        tab = 1;
        wardrobe();
      }
    } catch {
      if (edit && request === epoch && mode === "loading")
        open("error", "工位装扮", "<p>暂时无法读取装扮，请稍后重试。</p>" + button("reload", "重新读取"));
    }
  }
  function auth() {
    update();
    if (account === uid()) return;
    account = uid();
    epoch++;
    overlay.removeAttribute("aria-busy");
    temporarySky = null;
    state = null;
    busy = false;
    if (mode) close();
    apply();
    if (account) load();
  }
  function wardrobe() {
    const group = state.catalog[tab];
    const bill = newBill(state, choices);
    const total = bill.reduce((sum, it) => sum + it.price, 0);
    const tabs = state.catalog
      .map((g, i) => `<button data-do="tab${i}" aria-pressed="${tab === i}">${escapeHtml(g.name)}</button>`)
      .join("");
    const items = group.items
      .map((it, i) => {
        const label =
          state.choices[tab] === it.id
            ? "已装备"
            : !it.price
              ? "免费"
              : state.owned.includes(it.id)
                ? "已拥有"
                : coinAmountHtml(it.price);
        return `<button data-do="item${i}" aria-pressed="${choices[tab] === it.id}"><span class="desk-swatch">${icon(tab, i)}</span><span>${escapeHtml(it.title)}<small>${label}</small></span></button>`;
      })
      .join("");
    open(
      "dress",
      "工位装扮",
      `<div class="desk-crop"><div class="desk-room desk-preview">${artwork(holdings)}</div></div>
    <div class="desk-tabs">${tabs}</div><div class="desk-items${tab === 0 ? " desk-weather" : ""}">${items}</div>
    <div class="desk-bill">余额 ${coinAmountHtml(state.balance)}<button data-do="reset">恢复原样</button><button data-do="random">换一套</button></div>
    ${button("save", total ? "查看搭配 · " + coinAmountHtml(total) : "保存搭配", true)}`,
    );
    paint(body.querySelector(".desk-preview"), outfit(state, choices));
  }
  async function submit(confirm) {
    const bill = newBill(state, choices);
    const cost = bill.reduce((sum, it) => sum + it.price, 0);
    if (cost && !confirm) {
      const enough = state.balance >= cost;
      open(
        "confirm",
        "确认购买并装备",
        bill
          .map((it) => `<div class="desk-bill">${escapeHtml(it.title)}${coinAmountHtml(it.price)}</div>`)
          .join("") +
          `<p>本次支付 ${coinAmountHtml(cost)}，${enough ? "支付后剩余 " + coinAmountHtml(state.balance - cost) : "余额不足，还差 " + coinAmountHtml(cost - state.balance)}。</p>
       <p>已购装扮永久保留，再次装备免费。</p>` +
          (enough ? button("buy", "确认支付 " + coinAmountHtml(cost), true) : "") +
          button("back", "返回试装"),
      );
      return;
    }
    if ((confirm && mode !== "confirm") || (!confirm && mode !== "dress") || cost > state.balance) return;
    const request = ++epoch;
    busy = true;
    overlay.setAttribute("aria-busy", "true");
    try {
      const { data } = await api(route, { method: "POST", body: { choices, cost, revision: state.revision } });
      if (request !== epoch || uid() !== account) return;
      state = data.state;
      temporarySky = null;
      apply();
      busy = false;
      close();
      say(data.charged ? "装扮已购入并装备" : "搭配已保存");
    } catch (e) {
      if (request === epoch)
        open(
          "error",
          "核对工位",
          `<p>${escapeHtml(e.status ? e.message : "网络中断，请先核对已购装扮和余额。")}</p>` +
            button("reload", "查看最新状态"),
        );
    } finally {
      if (request === epoch) {
        busy = false;
        overlay.removeAttribute("aria-busy");
        refreshJiuCoinStatus().catch(() => {});
      }
    }
  }
  function startDress() {
    if (!uid()) return openAuthModal("login");
    open("loading", "工位装扮", "<p>正在打开抽屉…</p>");
    load(true);
  }
  overlay.addEventListener("click", (e) => {
    if (busy) return;
    const b = e.target.closest("button");
    if (e.target === overlay || (mode === "arcade" && e.target === body) || b?.dataset.do === "close") return close();
    if (!b) return;
    if (mode === "arcade") { if (b.id === "appUpdateBtn") close(); return; }
    const key = b.dataset.do || "";
    if (key === "reload") return startDress();
    if (!state || account !== uid()) return;
    if (key === "buy" || key === "save") return submit(key === "buy");
    if (key === "back") return wardrobe();
    if (mode !== "dress") return;
    if (key.startsWith("tab")) tab = Number(key.slice(3));
    if (key.startsWith("item")) choices[tab] = state.catalog[tab].items[Number(key.slice(4))].id;
    if (key === "reset") choices = state.catalog.map((g) => g.items[0].id);
    if (key === "random")
      choices = state.catalog.map((g) => g.items[Math.floor(Math.random() * g.items.length)].id);
    wardrobe();
  });
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
    if (e.key === "Tab") {
      const buttons = [...overlay.querySelectorAll("button,a[href],summary")].filter((b) => b.getClientRects().length);
      const first = buttons[0],
        last = buttons.at(-1);
      if (e.shiftKey && e.target === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && e.target === last) {
        e.preventDefault();
        first?.focus();
      }
    }
  });
  function arcade() {
    open("arcade","摸鱼时间","");
    let launching = false;
    mountMachine(body, {
      enabled:!!mini && !mini.hidden, balance:getAuthState().user?.jiuCoinBalance,
      async launch(game) {
        if (launching || mode!=="arcade")return;
        if(game.target){
          close();
          $(game.target)?.click();
          return;
        }
        if(!mini || mini.hidden)return;
        launching=true;
        const currentMachine=body.firstElementChild;
        try {
          const { openMiniGame }=await import("./mini-games.js");
          if(mode!=="arcade"||body.firstElementChild!==currentMachine)return;
          await close();
          if(!mode)await openMiniGame(game.id);
        } catch {
          say("小游戏暂时打不开，请重试");
        } finally { launching=false; }
      }
    });
    if(foot) {
      foot.replaceWith(anchor);
      body.querySelector(".os-cabinet-foot > div").append(foot);
    }
  }
  function update() {
    hit("pvp").hidden = $("homeArcadePvp").hidden;
    hit("daily").hidden = $("homeArcadeDaily").hidden;
    const wheel = $("jiuCoinDailyBtn");
    const title =
      !wheel || !uid() || wheel.classList.contains("is-wheel") ? "转盘" : wheel.disabled ? "已领取" : "领取";
    hit("wheel").querySelector("span").textContent = title;
    hit("wheel").setAttribute("aria-label", title);
    hit("wheel").title = title;
    for (const [key, id] of [
      ["check", "homeStreak"],
      ["ach", "homeAch"],
      ["wheel", "jiuCoinDailyBtn"],
    ]) {
      const src = $(id);
      hit(key).classList.toggle(
        "ready",
        src?.classList.contains("is-claimable") || src?.classList.contains("has-spins"),
      );
    }
  }
  const observer = new MutationObserver(update);
  // The wallet is mounted separately after session discovery.
  if ($("authChip"))
    observer.observe($("authChip"), {
      childList: true,
      attributes: true,
      subtree: true,
      attributeFilter: ["class", "disabled"],
    });
  for (const id of ["homeArcadePvp", "homeArcadeDaily", "homeStreak", "homeAch", "jiuCoinDailyBtn"]) {
    if ($(id)) observer.observe($(id), { attributes: true, attributeFilter: ["hidden", "class", "disabled"] });
  }
  function routeHome(key) {
    if (["dress", "check", "wheel", "ach", "shop"].includes(key) && !uid()) return openAuthModal("login");
    switch (key) {
      case "dress":
        return startDress();
      case "shop":
        return $("shopBtn").click();
      case "rank":
        return window.showLeaderboard();
      case "practice":
        return $("homeArcadeModes").click();
      case "daily":
        return $("homeArcadeDaily").querySelector("button").click();
      case "wheel":
        return $("jiuCoinDailyBtn")?.disabled ? say("今日已领取") : $("jiuCoinDailyBtn")?.click();
      case "check":
        return $("homeStreak").hidden ? say("签到暂未开放") : $("homeStreak").querySelector("button").click();
      case "ach":
        return $("homeAch").hidden ? say("成就暂未开放") : $("homeAch").click();
      case "phone":
      case "pvp":
        return $("homeArcadePvp").hidden ? say("对战暂未开放") : $("homeArcadePvp").click();
      case "records":
        return window.showMyGames();
      case "arcade":
        return arcade();
      case "screen":
        return open("account", "账户截图", `<div class="desk-zoom">${accountCard(panel)}</div>`);
      case "cat":
        return say(
          ["今天不追高，先摸鱼", "盯了一天，还是咖啡最提神", "今天的周报写了四个字：下周计划"][
            Math.floor(Math.random() * 3)
          ],
        );
      case "cup":
        return say("咖啡续上了，继续盯盘");
      case "plant":
        return say("浇点水，明天接着长");
      case "weather": {
        const skies =
          state?.catalog[0].items || ["晴空", "橘子落日", "深夜盯盘", "江南细雨"].map((title) => ({ title }));
        const available = skies
          .map((item, i) => (!item.price || state?.owned.includes(item.id) ? i : -1))
          .filter((i) => i >= 0);
        temporarySky = available[(available.indexOf(Number(room.dataset.sky)) + 1) % available.length];
        apply();
        return say(skies[temporarySky].title);
      }
    }
  }
  room.addEventListener("click", (e) => {
    const b = e.target.closest("[data-spot]");
    if (!b) return;
    const symbol = { cat: "♥", cup: "♨", plant: "+1" }[b.dataset.spot];
    if (symbol && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const fx = document.createElement("i");
      fx.className = "desk-fx";
      fx.textContent = symbol;
      fx.setAttribute("aria-hidden", "true");
      fx.style.left = b.style.left;
      fx.style.top = b.style.top;
      room.append(fx);
      setTimeout(() => fx.remove(), 1150);
    }
    if (b.dataset.spot === "wood") return knock(room, b);
    routeHome(b.dataset.spot);
  });
  document.addEventListener("stockgame:auth-changed", auth);
  update();
  apply();
  auth();
}
