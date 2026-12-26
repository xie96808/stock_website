import { closeAuthModal, displayAvatarUrl, getAuthState, openAuthModal } from "../auth.js";
import { applyFrameToImg } from "../avatar-frame.js";
import { rankPoints, rankProgress, rankIconPathForTitle } from "../../shared/pvpRating.js";
import { formatWinRate } from "./copy.js";
import { pvpEnabled, pvpFetch, whenAuthReady } from "./transport.js";
import { noteRankProfile, openRankHelp, placementGamesLeft } from "./rank-help.js";


/** Inline rank-group icon next to a title string. */
export function rankTitleWithIcon(titleText, { className = "pvp-rank-title" } = {}) {
  const wrap = document.createElement("span");
  wrap.className = className;
  const icon = document.createElement("img");
  icon.className = "pvp-rank-icon";
  icon.alt = "";
  icon.width = 22;
  icon.height = 22;
  icon.decoding = "async";
  icon.src = rankIconPathForTitle(titleText);
  icon.onerror = () => { icon.hidden = true; };
  const label = document.createElement("span");
  label.className = "pvp-rank-title-text";
  label.textContent = titleText || "";
  wrap.append(icon, label);
  return wrap;
}

export function appendRankProgress(parent, rating) {
  const band = rankProgress(rating);
  if (!band || !parent) return;
  const box = document.createElement("div");
  box.className = "pvp-rank-progress";
  const bar = document.createElement("div");
  bar.className = "pvp-rank-bar";
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", String(band.span));
  bar.setAttribute("aria-valuenow", String(band.current));
  bar.setAttribute("aria-label", band.maxed ? "已满级" : `段位进度 ${band.text}`);
  const fill = document.createElement("span");
  fill.style.width = `${band.current}%`;
  bar.append(fill);
  const fraction = document.createElement("span");
  fraction.className = "pvp-rank-fraction";
  fraction.textContent = band.text;
  const remain = document.createElement("span");
  remain.className = "pvp-rank-remain";
  remain.textContent = band.maxed ? "已满级" : `升级还需 ${band.remain}`;
  box.append(bar, fraction, remain);
  parent.append(box);
}

function recordChip(label, count, kind) {
  const node = document.createElement("span");
  node.className = `pvp-record pvp-record-${kind}`;
  node.textContent = `${count} ${label}`;
  return node;
}

/** Fox-style rank card: large title, colored win/loss. */
export function fillDossier(node, profile) {
  if (!node) return;
  node.replaceChildren();
  if (!profile) {
    node.hidden = true;
    return;
  }
  node.hidden = false;
  noteRankProfile(profile);
  // Hand-drawn rank card shell (ctl-rank-card): rank icon sits in the left slot.
  node.classList.add("ctl-rank-card");
  const emblem = document.createElement("img");
  emblem.className = "pvp-dossier-emblem";
  emblem.alt = "";
  emblem.setAttribute("aria-hidden", "true");
  emblem.width = 72;
  emblem.height = 72;
  emblem.decoding = "async";
  // Batch 2: HD rank art (144 / @2x 288) fills the 72×72 slot; legacy PNG is the fallback.
  const legacyIcon = rankIconPathForTitle(profile.title || "散户一段");
  const rankKey = (legacyIcon.match(/rank-([a-z]+)\.png/) || [])[1] || "";
  emblem.dataset.rank = rankKey;
  if (rankKey) {
    const hd = legacyIcon.replace(/\.png$/, "-hd");
    emblem.src = `${hd}.png`;
    emblem.srcset = `${hd}.png 1x, ${hd}@2x.png 2x`;
    emblem.onerror = () => {
      emblem.onerror = () => { emblem.hidden = true; };
      emblem.removeAttribute("srcset");
      emblem.src = legacyIcon;
    };
  } else {
    emblem.src = legacyIcon;
    emblem.onerror = () => { emblem.hidden = true; };
  }
  const img = document.createElement("img");
  img.className = "pvp-dossier-avatar";
  img.alt = "";
  img.width = 72;
  img.height = 72;
  img.src = displayAvatarUrl(profile);
  const avatarBtn = document.createElement("button");
  avatarBtn.type = "button";
  avatarBtn.className = "pvp-dossier-avatar-btn";
  avatarBtn.title = "更换头像";
  avatarBtn.setAttribute("aria-label", "更换头像");
  avatarBtn.append(img);
  applyFrameToImg(img, profile.avatarFrame, profile.avatarMedal);
  avatarBtn.addEventListener("click", () => openAuthModal("settings"));
  const body = document.createElement("div");
  body.className = "pvp-dossier-body";
  const name = document.createElement("p");
  name.className = "pvp-dossier-name";
  name.textContent = profile.nickname || "我";
  const rank = document.createElement("p");
  rank.className = "pvp-dossier-rank";
  rank.append(rankTitleWithIcon(profile.title || "散户一段"));
  body.append(name, rank);
  if (profile.inPlacement) {
    // 定级中 is tappable: opens 段位说明, and says how many rated games are left.
    const place = document.createElement("button");
    place.type = "button";
    place.className = "pvp-dossier-place pvp-dossier-place-btn";
    const left = placementGamesLeft(profile);
    // Short label keeps the rank line on one row at 360; the modal says 再打 N 局.
    place.textContent = "定级中";
    const hint = left == null ? "定级中，点开看段位说明" : `定级中：再打 ${left} 局定级，点开看段位说明`;
    place.title = hint;
    place.setAttribute("aria-label", hint);
    place.setAttribute("aria-haspopup", "dialog");
    place.addEventListener("click", () => openRankHelp(profile));
    body.append(place);
  }
  if (profile.rating != null && Number.isFinite(Number(profile.rating))) {
    const score = document.createElement("p");
    score.className = "pvp-dossier-score";
    score.textContent = `段位分 ${rankPoints(profile.rating)}`;
    body.append(score);
    appendRankProgress(body, profile.rating);
  }
  const record = document.createElement("div");
  record.className = "pvp-dossier-record";
  const scored = (Number(profile.wins) || 0) + (Number(profile.losses) || 0) + (Number(profile.draws) || 0);
  if (!scored || profile.empty) {
    const empty = document.createElement("span");
    empty.className = "pvp-dossier-empty";
    empty.textContent = "尚无战绩";
    record.append(empty);
  } else {
    record.append(
      recordChip("胜", profile.wins || 0, "win"),
      recordChip("负", profile.losses || 0, "loss"),
      recordChip("平", profile.draws || 0, "draw"),
    );
    const rate = formatWinRate(profile.winRate);
    if (rate) {
      const winRate = document.createElement("span");
      winRate.className = "pvp-dossier-rate";
      winRate.textContent = `胜率 ${rate}`;
      record.append(winRate);
    }
  }
  node.append(emblem, avatarBtn, body, record);
}

export async function syncPvpProfile() {
  const on = await pvpEnabled();
  const auth = getAuthState();
  const loggedIn = !!(auth.user && auth.ready !== false);
  // 对战档案 lives in the account panel (top-right 个人资料), not as a home chip.
  document.getElementById("pvpArchiveBtn")?.remove();

  const panel = document.getElementById("authSettingsPanel");
  if (!panel) return;
  let section = document.getElementById("pvpSettingsSection");
  if (on && !section) {
    section = document.createElement("div");
    section.id = "pvpSettingsSection";
    section.className = "pvp-settings";
    const title = document.createElement("p");
    title.className = "pvp-settings-title";
    title.textContent = "对战段位";
    const rank = document.createElement("div");
    rank.id = "pvpSettingsRank";
    rank.className = "pvp-settings-rank";
    rank.textContent = "段位";
    const archive = document.createElement("button");
    archive.type = "button";
    archive.id = "pvpSettingsArchiveBtn";
    archive.className = "auth-secondary auth-tile ctl ctl-secondary pvp-settings-archive";
    archive.dataset.ctlKind = "secondary";
    archive.dataset.state = "default";
    const label = document.createElement("span");
    label.className = "ctl-label";
    label.textContent = "我的战绩";
    archive.append(label);
    archive.addEventListener("click", () => {
      closeAuthModal();
      if (typeof window.showMyGames === "function") window.showMyGames();
      else import("../my-games.js").then((mod) => mod.showMyGames()).catch(() => {});
    });
    section.append(title, rank);
    const grid = document.getElementById("authEntryGrid");
    if (grid) grid.prepend(archive);
    else section.append(archive);
    panel.insertBefore(section, grid || panel.querySelector(".auth-actions") || null);
  }
  if (section) section.hidden = !on;
  const archiveBtn = document.getElementById("pvpSettingsArchiveBtn");
  if (archiveBtn) archiveBtn.hidden = !(on && loggedIn);
  const rank = document.getElementById("pvpSettingsRank");
  if (rank && on && loggedIn) {
    pvpFetch("/me/pvp/stats").then(({ data }) => {
      const place = data?.title?.inPlacement ? " · 定级中" : "";
      const name = `${data?.title?.name || "散户一段"}${place}`;
      rank.textContent = "";
      rank.append(rankTitleWithIcon(name));
      appendRankProgress(rank, data?.rating);
    }).catch(() => {});
  }
}

/** Deep links and old 「对战档案」 callers land on the aggregated archive, 双人 tab. */
export async function showPvpHistory() {
  const auth = await whenAuthReady();
  if (!auth.user) {
    openAuthModal("login");
    return;
  }
  import("./result.js").then((mod) => mod.releasePvpResult()).catch(() => {});
  if (typeof window.showMyGames === "function") {
    return window.showMyGames({ tab: "pvp", origin: "pvp-lobby" });
  }
  const mine = await import("../my-games.js");
  return mine.showMyGames({ tab: "pvp", origin: "pvp-lobby" });
}

export { displayAvatarUrl };
