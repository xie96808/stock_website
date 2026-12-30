import { coinAmountHtml } from "./unit-icons.js";
import { MINI_COST } from "../shared/miniGames.js";

export function sceneBar(title, id, back) {
  return `<div class="os-nav">
    <button type="button" class="office-cross" id="${back}" data-do="close" aria-label="关闭"></button>
    <h2 id="${id}">${title}</h2><span class="os-wallet"></span>
  </div>`;
}

export function walletHtml(n) {
  return n == null ? "" : coinAmountHtml(Number(n).toLocaleString("zh-CN"), { size: 18 });
}

// Source rectangles in the original 852 × 1846 scene sheets. Only the illustrations
// are reused: current rewards, balances, selected items and labels come from live data.
export function crop(sheet, x, y, w, h, cls = "") {
  return `<i class="os-sprite ${cls}" aria-hidden="true" style="aspect-ratio:${w}/${h};background-image:var(--${sheet});background-size:${85200 / w}% ${184600 / h}%;background-position:${(100 * x) / (852 - w)}% ${(100 * y) / (1846 - h)}%"></i>`;
}

// Content-based art ids stay stable when a prize is claimed or moves between pages.
const medals = {
  games_1: 0,
  games_10: 1,
  games_50: 2,
  games_200: 3,
  profit_1: 4,
  profit_10: 5,
  ret_20: 6,
  ret_50: 7,
  avg_2: 8,
  avg_5: 23,
  avg_8: 24,
  dd10_1: 9,
  dd5_1: 10,
  dd5_10: 16,
  calm_20: 17,
  beat_1: 11,
  beat_10: 4,
  beat_30: 7,
  wstreak_3: 12,
  wstreak_5: 5,
  wstreak_8: 3,
  daily_1: 13,
  daily_10: 24,
  puzzle_1: 14,
  puzzle_10: 11,
  pvp_1: 15,
  pvp_win_1: 16,
  pvp_win_10: 3,
  streak_3: 13,
  streak_7: 17,
  streak_14: 5,
  streak_30: 23,
  streak_100: 3,
  streak_cycle_3: 6,
  quiz_1: 18,
  quiz_7: 24,
  quiz_30: 21,
  wheel_10: 19,
  invite_1: 22,
  invite_5: 20,
  invite_20: 2,
};
export function trophy(it) {
  const n = Object.hasOwn(medals, it.key) ? medals[it.key] : 0;
  const row = Math.floor(n / 5);
  const y = [0, 260, 497, 735, 978, 1239];
  const x = [5, 257, 503, 748, 995, 1253];
  const col = n % 5;
  return `<svg class="os-trophy" viewBox="0 0 ${x[col + 1] - x[col]} ${y[row + 1] - y[row]}" aria-hidden="true">
    <svg width="${x[col + 1] - x[col]}" height="${y[row + 1] - y[row]}" overflow="hidden">
      <image href="assets/office/trophies.webp" x="-${x[col]}" y="-${y[row]}" width="1254" height="1254"/>
    </svg></svg>`;
}

export function awardPage(state, filter, page) {
  const all = state.items || [];
  const selected = all.filter((it) => filter === "all" || it.group === filter);
  const available = selected.filter((it) => it.claimable);
  const sorted = [
    ...available,
    ...selected.filter((it) => !it.claimable && it.claimed),
    ...selected.filter((it) => !it.claimable && !it.claimed),
  ];
  const count = Math.max(1, Math.ceil(sorted.length / 9));
  const index = Math.max(0, Math.min(page, count - 1));
  return { index, count, items: sorted.slice(index * 9, index * 9 + 9) };
}

export function cartridgeList(enabled) {
  return [
    { id: "king", name: "谁是涨停王", cost: MINI_COST.king, info: "5 关 · 96 组行情" },
    { id: "day", name: "股神的一天", cost: MINI_COST.day, info: "100 万本金 · 10 次抉择" },
    { id: "learn", name: "知识学习", info: "读懂 K 线 · 每日答题", target: "homeArcadeLearn" },
    { id: "past", name: "假如买了该多好", info: "回到过去 · 重看行情", target: "homeArcadeHindsight" },
  ].filter((item) => enabled || item.target);
}

export function mountMachine(root, { enabled, balance, launch }) {
  const games = cartridgeList(enabled);
  let index = 0;
  let start;

  const tabs = games.map((g, i) => {
    const slot = enabled ? i : i + 2;
    return `<button type="button" data-slot="${i}" aria-label="${g.name}">${crop("arcade", 48 + slot * 193, 1046, 187, 183)}</button>`;
  });
  root.innerHTML = `<div class="os-scene os-machine">
    ${sceneBar("摸鱼时间", "machineTitle", "machineBack")}
    <div class="os-display" aria-live="polite"></div>
    <button class="os-prev" aria-label="上一张卡带">◀</button><button class="os-next" aria-label="下一张卡带">▶</button>
    <div class="os-carts">${tabs.join("")}</div>
    <button class="os-stick" aria-label="拨动摇杆切换游戏"></button>
    <button class="os-play" aria-label="开始游戏"></button>
    <div class="os-price"></div>
    <details class="os-cabinet-foot"><summary>App 下载与更新</summary><div></div></details>
  </div>`;
  root.querySelector(".os-wallet").innerHTML = walletHtml(balance);
  const display = root.querySelector(".os-display");
  const stick = root.querySelector(".os-stick");
  stick.innerHTML = crop("arcade", 125, 1235, 195, 203, "os-ball");
  function select(i) {
    index = (i + games.length) % games.length;
    const game = games[index];
    const slot = enabled ? index : index + 2;
    const picture =
      slot === 1
        ? '<img src="assets/mini-games/scenes/scene-01-0-maozhua.jpg" alt="">'
        : trophy({ key: slot === 2 ? "quiz_1" : "streak_7" });
    const cover =
      slot === 0 ? crop("arcade", 140, 392, 573, 490, "os-king-cover") : `<strong>${game.name}</strong>${picture}`;
    display.innerHTML = `${cover}<b>${game.info}</b><span>${games.map((_, n) => (n === index ? "●" : "○")).join(" ")}</span>`;
    root.querySelector(".os-price").innerHTML = game.cost
      ? "每局 " + coinAmountHtml(game.cost, { size: 19 })
      : "免费";
    root.querySelectorAll("[data-slot]").forEach((b, n) => b.setAttribute("aria-pressed", String(n === index)));
    root.querySelector(".os-play").setAttribute("aria-label", "开始 · " + game.name);
  }
  function move(step) {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      stick.firstElementChild.animate?.([{ rotate: "0deg" }, { rotate: step * 18 + "deg" }, { rotate: "0deg" }], {
        duration: 235,
      });
    select(index + step);
  }
  const machine = root.firstElementChild;
  // Without the native artwork the tap target must still have a visible start label.
  const play = machine.querySelector(".os-play");
  play.innerHTML = "<span>开始</span>";
  machine.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      move(e.key === "ArrowLeft" ? -1 : 1);
    }
  });
  machine.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-slot")) select(+b.dataset.slot);
    if (b.matches(".os-prev")) move(-1);
    if (b.matches(".os-next")) move(1);
    if (b.matches(".os-play")) launch(games[index]);
  });
  for (const area of [display, stick]) {
    area.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary) return;
      area.setPointerCapture(e.pointerId);
      start = e.clientX;
    });
    area.addEventListener("pointercancel", () => {
      start = null;
    });
    area.addEventListener("pointerup", (e) => {
      if (start == null || !e.isPrimary) return;
      const dx = e.clientX - start;
      start = null;
      if (Math.abs(dx) > 18) move(Math.sign(dx) * (area === stick ? 1 : -1));
      else if (area === stick) move(1);
    });
  }
  stick.addEventListener("click", (e) => {
    if (e.detail === 0 && !e.pointerType) move(1);
  });
  select(0);
}
