import test from "node:test";
import assert from "node:assert/strict";
import { buildBattleInviteUrl, buildBattleSharePayload, PVP_INVITE_SHARE_TEXT } from "../../js/pvp/copy.js";

test("battle invite URL is path-based for link-card crawlers", () => {
  assert.equal(
    buildBattleInviteUrl("ab3defgh", "https://stockgame.xieyw.top"),
    "https://stockgame.xieyw.top/invite.html?c=ab3defgh",
  );
  assert.equal(
    buildBattleInviteUrl("AB3DEFGH", "https://stockgame.xieyw.top/"),
    "https://stockgame.xieyw.top/invite.html?c=ab3defgh",
  );
  assert.equal(buildBattleInviteUrl("short", "https://stockgame.xieyw.top"), "");
  assert.equal(buildBattleInviteUrl("#########", "https://stockgame.xieyw.top"), "");
});

test("battle share payload keeps a short clipboard line plus the invite URL", () => {
  const payload = buildBattleSharePayload("ab3defgh", "https://stockgame.xieyw.top");
  assert.equal(payload.url, "https://stockgame.xieyw.top/invite.html?c=ab3defgh");
  assert.match(payload.title, /早知道当初不炒了/);
  assert.equal(payload.text, PVP_INVITE_SHARE_TEXT);
  assert.equal(payload.clipboard, `${payload.text}\n${payload.url}`);
  assert.doesNotMatch(payload.clipboard, /#\/pvp\/join\//);
});

test("invite.html link-preview descriptions match PVP_INVITE_SHARE_TEXT", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../../invite.html", import.meta.url), "utf8");
  const get = (re) => (html.match(re) || [])[1];
  for (const re of [
    /<meta\s+name="description"\s+content="([^"]*)"/,
    /<meta\s+property="og:description"\s+content="([^"]*)"/,
    /<meta\s+name="twitter:description"\s+content="([^"]*)"/,
  ]) assert.equal(get(re), PVP_INVITE_SHARE_TEXT, String(re));
  // No JS-SDK share config today; if one is added, its desc must use the same text.
  for (const m of html.matchAll(/\bdesc\s*:\s*["'`]([^"'`]*)["'`]/g)) assert.equal(m[1], PVP_INVITE_SHARE_TEXT);
});

test("发给微信好友 is app-only: needs the shell bridge and an installed WeChat", async () => {
  const { canSendToWeChat } = await import("../../js/pvp/invite-share.js");
  assert.equal(canSendToWeChat({}), false);
  assert.equal(canSendToWeChat({ StockGameApp: { saveImage() {} } }), false);
  assert.equal(canSendToWeChat({ StockGameApp: { shareImageToWeChat() {}, canShareToWeChat: () => true } }), true);
  assert.equal(canSendToWeChat({ StockGameApp: { shareImageToWeChat() {}, canShareToWeChat: () => false } }), false);
  assert.equal(canSendToWeChat({ StockGameApp: { shareImageToWeChat() {}, canShareToWeChat: () => { throw new Error("x"); } } }), false);
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
  assert.match(html, /id="pvpShareWeChatBtn"[^>]*hidden/);
  const stampCss = await readFile(new URL("../../css/stamp-actions.css", import.meta.url), "utf8");
  assert.match(stampCss, /#pvpShareWeChatBtn \.pvp-share-icon/);
  assert.match(stampCss, /stroke: #fff8ee/);
  assert.match(stampCss, /translateX\(calc\(-50% - 0\.8px\)\)/);
});

test("Android shell sends the invite image straight to WeChat ShareImgUI with a chooser fallback", async () => {
  const { readFile } = await import("node:fs/promises");
  const kt = await readFile(new URL("../../android-app/app/src/main/java/top/xieyw/stockgame/MainActivity.kt", import.meta.url), "utf8");
  assert.match(kt, /fun shareImageToWeChat\(base64: String\?, fileName: String\?\): String/);
  assert.match(kt, /"com\.tencent\.mm\.ui\.tools\.ShareImgUI"/);
  assert.match(kt, /type = "image\/png"/);
  assert.match(kt, /FileProvider\.getUriForFile/);
  assert.match(kt, /launchChooser\(uri, "发给微信好友"\)/);
  const manifest = await readFile(new URL("../../android-app/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
  assert.match(manifest, /<queries>\s*<package android:name="com\.tencent\.mm" \/>\s*<\/queries>/);
  const gradle = await readFile(new URL("../../android-app/app/build.gradle.kts", import.meta.url), "utf8");
  // 版本号每次发版都会变；这里只要求它存在且不低于带微信直发的 1.1.7（versionCode 22）。
  const code = Number(gradle.match(/versionCode = (\d+)/)?.[1]);
  assert.ok(code >= 22, `versionCode ${code} should be >= 22`);
  assert.match(gradle, /versionName = "\d+\.\d+\.\d+"/);
});

test("A-03: shell reports the screen that really opened; chooser copy fits both fallbacks", async () => {
  const { readFile } = await import("node:fs/promises");
  const kt = await readFile(new URL("../../android-app/app/src/main/java/top/xieyw/stockgame/MainActivity.kt", import.meta.url), "utf8");
  const fn = kt.slice(kt.indexOf("fun shareImageToWeChat"), kt.indexOf("fun canShareToWeChat"));
  // "wechat" only after startActivity(ShareImgUI) succeeded on the UI thread.
  assert.ok(fn.indexOf('outcome.set("wechat")') > fn.indexOf("startActivity(direct)"));
  assert.match(fn, /outcome\.set\(if \(launchChooser\(uri, "发给微信好友"\)\) "chooser" else "error"\)/);
  assert.match(fn, /done\.await\(SHARE_WAIT_MS, TimeUnit\.MILLISECONDS\)\) return "chooser"/);
  assert.doesNotMatch(fn, /\n\s*return "wechat"/);
  const js = await readFile(new URL("../../js/pvp/invite-share.js", import.meta.url), "utf8");
  assert.match(js, /chooser: "没能直接打开微信，已打开系统分享"/);
  assert.doesNotMatch(js, /没找到微信/);
});

test("A-01: App back key asks window.__sgBack first, old pages keep the 1.1.6 path", async () => {
  const { readFile } = await import("node:fs/promises");
  const kt = await readFile(new URL("../../android-app/app/src/main/java/top/xieyw/stockgame/MainActivity.kt", import.meta.url), "utf8");
  const back = kt.slice(kt.indexOf("onBackPressedDispatcher.addCallback"), kt.indexOf("if (savedInstanceState != null)"));
  assert.match(back, /webView\.evaluateJavascript\(BackLogic\.SCRIPT\)/);
  assert.match(back, /BackAction\.WEBVIEW_BACK -> webView\.goBack\(\)/);
  assert.match(back, /BackAction\.EXIT -> \{\s*isEnabled = false\s*onBackPressedDispatcher\.onBackPressed\(\)/);
  assert.match(back, /postDelayed\(\{ settle\(ticket, null\) \}, BACK_ANSWER_TIMEOUT_MS\)/);
  const logic = await readFile(new URL("../../android-app/app/src/main/java/top/xieyw/stockgame/BackLogic.kt", import.meta.url), "utf8");
  assert.match(logic, /typeof window\.__sgBack==='function'&&window\.__sgBack\(\)===true/);
  assert.match(logic, /jsResult\?\.trim\(\) == "true"/);
});

test("WeChat in-app browser: 分享对战 shows the ··· guide instead of the copy fallback", async () => {
  const g = await import("../../js/pvp/wechat-guide.js");
  const wxAndroid = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/150 Mobile Safari/537.36 XWEB/1300 MMWEBSDK/20260901 MicroMessenger/8.0.76.2860(0x28004C3D) NetType/WIFI Language/zh_CN";
  const wxIos = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.76(0x18004c2b) NetType/WIFI";
  assert.equal(g.isWeChatBrowser(wxAndroid), true);
  assert.equal(g.isWeChatBrowser(wxIos), true);
  assert.equal(g.isWeChatBrowser("Mozilla/5.0 (iPhone) Safari/604.1"), false);
  assert.equal(g.isIosUa(wxIos), true);
  assert.equal(g.isIosUa(wxAndroid), false);
  assert.equal(g.invitePath("https://stockgame.xieyw.top/invite.html?c=abcd2345", "https://stockgame.xieyw.top"), "/invite.html?c=abcd2345");
  assert.equal(g.invitePath("https://evil.example/x", "https://stockgame.xieyw.top"), null);
  const { readFile } = await import("node:fs/promises");
  const lobby = await readFile(new URL("../../js/pvp/lobby.js", import.meta.url), "utf8");
  const share = lobby.slice(lobby.indexOf("async function shareBattle"));
  assert.ok(share.indexOf("isWeChatBrowser()") > -1 && share.indexOf("isWeChatBrowser()") < share.indexOf("copyText(payload.clipboard)"));
  const guide = await readFile(new URL("../../js/pvp/wechat-guide.js", import.meta.url), "utf8");
  assert.match(guide, /点右上角 <span class="pvp-wx-dots" aria-hidden="true">···<\/span> 发送给朋友/);
  assert.match(guide, /或长按图片保存，再发给朋友/);
  assert.doesNotMatch(guide, /alert\(/);
});
