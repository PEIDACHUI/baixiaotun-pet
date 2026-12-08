/**
 * 白小豚桌宠 · macOS 宿主（Electron）
 * ---------------------------------------------------------------
 * 职责和 Windows 版 WPF 宿主一一对应：
 *   透明置顶窗口 / 拖拽 / 点击穿透 / 托盘菜单 / 设置持久化 /
 *   全局光标轮询（悬停语音）/ 键鼠联动（可选原生钩子）/ 皮肤目录
 * 前端仍然是 ../web 里的那套 ES Module Canvas，不做任何改动，
 * 靠 preload 把 window.chrome.webview 这套消息接口补齐。
 */

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, nativeImage, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");

const APP_NAME = "白小豚桌宠";
const BASE_W = 560;
const BASE_H = 440;

app.setName(APP_NAME);
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

const GOT_LOCK = app.requestSingleInstanceLock();
if (!GOT_LOCK) app.quit();

// ---------------- 路径 ----------------

const APP_DIR = app.isPackaged ? path.join(process.resourcesPath, "app") : __dirname;

function firstExisting(list) {
  for (const p of list) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return list[list.length - 1];
}

const WEB_DIR = firstExisting([
  path.join(APP_DIR, "web"),
  path.join(__dirname, "..", "web"),
]);

const SKINS_BUNDLED = firstExisting([
  path.join(APP_DIR, "skins"),
  path.join(__dirname, "..", "skins"),
]);

const ASSETS_DIR = firstExisting([
  path.join(APP_DIR, "assets"),
  path.join(__dirname, "assets"),
]);

const USER_DATA = app.getPath("userData");
const USER_SKINS = path.join(USER_DATA, "skins");
const SETTINGS_FILE = path.join(USER_DATA, "settings.json");
const LOG_FILE = path.join(USER_DATA, "log.txt");

function log(msg) {
  try {
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()}  ${msg}\n`);
  } catch {
    /* ignore */
  }
}

// ---------------- 设置 ----------------

const DEFAULTS = {
  left: null,
  top: null,
  scale: 1.25,
  skinId: "tjb",
  outfitId: "tjb",
  topMost: true,
  clickThrough: false,
  hidden: false,
  enableInputLink: true,
  loopVoice: true,
  fishing: false,
};

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    return Object.assign({}, DEFAULTS, raw);
  } catch {
    return Object.assign({}, DEFAULTS);
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), "utf8");
  } catch (err) {
    log("save settings failed: " + err.message);
  }
}

let settings = loadSettings();

// ---------------- 皮肤目录：首次启动把内置皮肤复制到用户目录 ----------------

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function ensureUserSkins() {
  try {
    const hasAny =
      fs.existsSync(USER_SKINS) &&
      fs.readdirSync(USER_SKINS, { withFileTypes: true }).some((e) => e.isDirectory());
    if (!hasAny && fs.existsSync(SKINS_BUNDLED)) {
      copyDir(SKINS_BUNDLED, USER_SKINS);
      log("copied bundled skins -> " + USER_SKINS);
    }
  } catch (err) {
    log("ensureUserSkins failed: " + err.message);
  }
}

function scanSkins() {
  const out = [];
  try {
    for (const entry of fs.readdirSync(USER_SKINS, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(USER_SKINS, entry.name, "manifest.json");
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        out.push({
          id: m.id || entry.name,
          name: m.name || entry.name,
          outfits: (m.outfits || []).map((o) => ({ id: o.id, name: o.name || o.id })),
          stickers: (m.stickers || [])
            .filter((s) => s && typeof s.id === "string")
            .map((s) => ({ id: s.id, label: s.label || s.id })),
        });
      } catch (err) {
        log("bad manifest: " + manifestPath + " " + err.message);
      }
    }
  } catch (err) {
    log("scanSkins failed: " + err.message);
  }
  return out;
}

// ---------------- 本地静态服务（避免 file:// 画布污染，fetch 也能用） ----------------

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function resolveRequest(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  let base = null;
  let rel = null;
  if (clean.startsWith("/skins/")) {
    base = USER_SKINS;
    rel = clean.slice("/skins/".length);
  } else if (clean.startsWith("/web/")) {
    base = WEB_DIR;
    rel = clean.slice("/web/".length);
  } else {
    return null;
  }
  const full = path.normalize(path.join(base, rel));
  if (!full.startsWith(path.normalize(base))) return null;
  return full;
}

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const file = resolveRequest(req.url || "/");
      if (!file) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) {
          res.writeHead(404);
          res.end("not found");
          return;
        }
        const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
        const range = req.headers.range;
        if (range && /^bytes=/.test(range)) {
          const [s, e] = range.replace("bytes=", "").split("-");
          const start = parseInt(s, 10) || 0;
          const end = e ? parseInt(e, 10) : st.size - 1;
          res.writeHead(206, {
            "Content-Type": type,
            "Content-Length": end - start + 1,
            "Content-Range": `bytes ${start}-${end}/${st.size}`,
            "Accept-Ranges": "bytes",
          });
          fs.createReadStream(file, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, {
          "Content-Type": type,
          "Content-Length": st.size,
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-cache",
        });
        fs.createReadStream(file).pipe(res);
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

// ---------------- 键鼠联动（可选，需要系统「辅助功能」授权） ----------------

let inputHook = null;

function initInputHook() {
  if (inputHook) return inputHook;
  try {
    const { MacInputHook } = require("./inputhook.js");
    inputHook = new MacInputHook({
      onEvent: (e) => postToWeb({ type: "input", evt: e.type, code: e.code, nx: e.nx, ny: e.ny }),
      onError: (msg) => log("input hook: " + msg),
    });
    return inputHook;
  } catch (err) {
    log("input hook module unavailable: " + err.message);
    return null;
  }
}

let inputHookAvailable = false;
let inputHookRunning = false;
let permissionHintShown = false;

/** 打开「系统设置 → 隐私与安全性 → 辅助功能」 */
function openAccessibilitySettings() {
  shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
}

function startInputHook(silent = true) {
  const hook = initInputHook();
  if (!hook) return false;
  // 钩子只启动一次，之后再调 start 会直接失败，这里用 running 标记兜住
  if (inputHookRunning) return true;
  const ok = hook.start();
  inputHookRunning = !!ok;
  if (!ok && !silent && !permissionHintShown) {
    permissionHintShown = true;
    // 没授权时给一次明确引导，别让用户猜
    try {
      dialog.showMessageBox({
        type: "info",
        title: "键鼠联动需要授权",
        message: "macOS 需要「辅助功能」权限才能读取全局按键。",
        detail:
          "点「去授权」后，在「系统设置 → 隐私与安全性 → 辅助功能」里勾选「白小豚桌宠」，然后重启桌宠即可。",
        buttons: ["去授权", "以后再说"],
        defaultId: 0,
        cancelId: 1,
      }).then((r) => {
        if (r.response === 0) openAccessibilitySettings();
      });
    } catch (err) {
      log("permission dialog failed: " + err.message);
    }
  }
  return inputHookRunning;
}

// ---------------- 窗口 ----------------

let win = null;
let tray = null;
let port = 0;
let webReady = false;
let dragging = false;
let dragStart = { x: 0, y: 0, left: 0, top: 0 };
let cursorTimer = null;
let lastCursor = { inside: false, nx: -1, ny: -1 };

function scaleOf() {
  const v = Number(settings.scale);
  return Math.min(2, Math.max(0.5, Number.isFinite(v) && v > 0 ? v : 1));
}

function defaultPosition(w, h) {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + area.width - w - 40),
    y: Math.round(area.y + area.height - h - 20),
  };
}

function createWindow() {
  const scale = scaleOf();
  const w = Math.round(BASE_W * scale);
  const h = Math.round(BASE_H * scale);
  const pos =
    settings.left == null || settings.top == null
      ? defaultPosition(w, h)
      : { x: Math.round(settings.left), y: Math.round(settings.top) };

  win = new BrowserWindow({
    width: w,
    height: h,
    x: pos.x,
    y: pos.y,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(APP_DIR, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      devTools: true,
    },
  });

  win.setMenuBarVisibility(false);
  applyTopMost(settings.topMost);
  try {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    /* 旧系统忽略 */
  }

  win.loadURL(`http://127.0.0.1:${port}/web/index.html`);
  win.once("ready-to-show", () => {
    if (settings.hidden) return;
    win.showInactive();
    applyClickThrough(settings.clickThrough);
  });

  win.webContents.on("did-finish-load", () => {
    webReady = true;
    // 页面刚就绪时把光标状态重置，让下一帧一定重发一次（否则光标停在原地会一直漏触发）
    lastCursor = { inside: false, nx: -1, ny: -1 };
    sendInit();
  });

  win.webContents.on("render-process-gone", (_e, d) => log("renderer gone: " + JSON.stringify(d)));
  win.webContents.on("console-message", (_e, level, message, line, source) => {
    log(`[web] ${message} (${source}:${line})`);
  });
  win.webContents.on("did-fail-load", (_e, code, desc, url) =>
    log(`did-fail-load ${code} ${desc} ${url}`)
  );
  win.webContents.on("context-menu", () => {}); // 页面自己处理右键

  win.on("move", () => {
    if (!dragging) savePosition();
  });

  win.on("closed", () => {
    win = null;
  });

  win.on("hide", () => sendToWeb({ type: "visible", on: false }));
}

function savePosition() {
  if (!win) return;
  const b = win.getBounds();
  settings.left = b.x;
  settings.top = b.y;
  saveSettings();
}

// ---------------- 与前端通信 ----------------

function sendToWeb(payload) {
  if (!win || win.isDestroyed() || !webReady) return;
  try {
    win.webContents.send("host-message", payload);
  } catch (err) {
    log("send failed: " + err.message);
  }
}

function postToWeb(payload) {
  sendToWeb(payload);
}

function sendInit() {
  const payload = {
    type: "init",
    skinId: settings.skinId,
    outfitId: settings.outfitId,
    scale: settings.scale,
    clickThrough: settings.clickThrough,
    inputLink: settings.enableInputLink && inputHookAvailable,
    voiceLoop: settings.loopVoice,
    fishing: settings.fishing,
    skins: scanSkins().map((s) => ({
      id: s.id,
      name: s.name,
      outfits: s.outfits.map((o) => ({ id: o.id, name: o.name })),
    })),
  };
  sendToWeb(payload);
}

ipcMain.on("web-message", (_event, msg) => {
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "ready":
      sendInit();
      break;
    case "dragStart":
      dragging = true;
      dragStart = { x: Number(msg.x) || 0, y: Number(msg.y) || 0, left: win.getBounds().x, top: win.getBounds().y };
      break;
    case "dragMove":
      if (!dragging || !win) break;
      win.setBounds({
        x: Math.round(dragStart.left + (Number(msg.x) - dragStart.x)),
        y: Math.round(dragStart.top + (Number(msg.y) - dragStart.y)),
        width: win.getBounds().width,
        height: win.getBounds().height,
      });
      break;
    case "dragEnd":
      dragging = false;
      savePosition();
      break;
    case "menu":
      showMenuAtCursor();
      break;
    case "outfit":
      settings.skinId = msg.skin || settings.skinId;
      settings.outfitId = msg.outfit || "";
      saveSettings();
      break;
    case "quit":
      app.quit();
      break;
    default:
      log("unhandled web message: " + msg.type);
      break;
  }
});

// ---------------- 全局光标轮询 → 悬停语音 ----------------

function startCursorWatcher() {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !webReady) return;
    if (settings.hidden || settings.clickThrough || !win.isVisible()) return;
    if (dragging) return;

    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    const nx = (p.x - b.x) / Math.max(1, b.width);
    const ny = (p.y - b.y) / Math.max(1, b.height);

    if (
      inside === lastCursor.inside &&
      Math.abs(nx - lastCursor.nx) < 0.002 &&
      Math.abs(ny - lastCursor.ny) < 0.002
    ) {
      return;
    }
    lastCursor = { inside, nx, ny };
    sendToWeb({ type: "cursor", on: inside, nx, ny });
  }, 80);
}

// ---------------- 窗口能力 ----------------

function applyTopMost(on) {
  if (!win) return;
  if (on) win.setAlwaysOnTop(true, "floating");
  else win.setAlwaysOnTop(false);
  try {
    win.setVisibleOnAllWorkspaces(!!on, { visibleOnFullScreen: !!on });
  } catch {
    /* ignore */
  }
}

function applyClickThrough(on) {
  if (!win) return;
  win.setIgnoreMouseEvents(!!on, { forward: true });
  log("click-through=" + on);
}

function setScale(scale) {
  settings.scale = Math.min(2, Math.max(0.5, scale));
  saveSettings();
  if (!win) return;
  const b = win.getBounds();
  win.setBounds({
    x: b.x,
    y: b.y,
    width: Math.round(BASE_W * settings.scale),
    height: Math.round(BASE_H * settings.scale),
  });
  sendToWeb({ type: "scale", value: settings.scale });
}

function applySkin(skinId, outfitId) {
  settings.skinId = skinId;
  settings.outfitId = outfitId || "";
  saveSettings();
  sendToWeb({ type: "outfit", skin: skinId, outfit: settings.outfitId });
}

function setTopMost(on) {
  settings.topMost = !!on;
  saveSettings();
  applyTopMost(settings.topMost);
}

function setClickThrough(on) {
  settings.clickThrough = !!on;
  saveSettings();
  applyClickThrough(settings.clickThrough);
  sendToWeb({ type: "passthrough", on: settings.clickThrough });
}

function showPet() {
  settings.hidden = false;
  saveSettings();
  if (!win) return;
  win.showInactive();
  applyTopMost(settings.topMost);
  sendToWeb({ type: "visible", on: true });
}

function hidePet() {
  settings.hidden = true;
  saveSettings();
  sendToWeb({ type: "visible", on: false });
  if (win) win.hide();
}

function resetPosition() {
  if (!win) return;
  const b = win.getBounds();
  const pos = defaultPosition(b.width, b.height);
  win.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height });
  savePosition();
}

function reloadSkins() {
  sendToWeb({ type: "reload" });
  sendInit();
}

function setFishing(on) {
  settings.fishing = !!on;
  saveSettings();
  sendToWeb({ type: "fishing", on: settings.fishing });
}

function setVoiceLoop(on) {
  settings.loopVoice = !!on;
  saveSettings();
  sendToWeb({ type: "voiceLoop", on: settings.loopVoice });
}

function setInputLink(on) {
  settings.enableInputLink = !!on;
  saveSettings();
  if (on) {
    startInputHook(false);
  } else {
    inputHook?.stop();
    inputHookRunning = false;
  }
  sendToWeb({ type: "inputLink", on: !!on && inputHookRunning });
  if (on && !inputHookRunning) settings.enableInputLink = true; // 授权后重启即自动生效
}

// ---------------- 菜单 ----------------

function isAutoStartEnabled() {
  try {
    return app.getLoginItemSettings().openAtLogin === true;
  } catch {
    return false;
  }
}

function setAutoStart(on) {
  try {
    app.setLoginItemSettings({ openAtLogin: !!on });
  } catch (err) {
    log("setLoginItemSettings failed: " + err.message);
  }
}

function buildSkinSubmenu() {
  const skins = scanSkins();
  if (!skins.length) {
    return [{ label: "（皮肤目录为空）", enabled: false }];
  }
  return skins.map((skin) => ({
    label: skin.name,
    submenu: skin.outfits.length
      ? skin.outfits.map((o) => ({
          label: o.name || o.id,
          type: "checkbox",
          checked: settings.skinId === skin.id && settings.outfitId === o.id,
          click: () => applySkin(skin.id, o.id),
        }))
      : [{ label: skin.id, click: () => applySkin(skin.id, "") }],
  }));
}

function buildStickerSubmenu() {
  const skin = scanSkins().find((s) => s.id === settings.skinId);
  const items = [
    { label: "随机来一张", click: () => sendToWeb({ type: "sticker", id: "" }) },
  ];
  if (skin && skin.stickers.length) {
    items.push({ type: "separator" });
    for (const s of skin.stickers) {
      items.push({ label: s.label, click: () => sendToWeb({ type: "sticker", id: s.id }) });
    }
  }
  return items;
}

function buildMenuTemplate() {
  return [
    {
      label: settings.hidden ? "显示桌宠" : "隐藏桌宠",
      click: () => (settings.hidden ? showPet() : hidePet()),
    },
    { type: "separator" },
    {
      label: "窗口置顶",
      type: "checkbox",
      checked: settings.topMost,
      click: (item) => setTopMost(item.checked),
    },
    {
      label: "点击穿透（鼠标穿过桌宠）",
      type: "checkbox",
      checked: settings.clickThrough,
      click: (item) => setClickThrough(item.checked),
    },
    {
      label: !inputHookAvailable
        ? "键鼠联动（未安装原生钩子）"
        : inputHookRunning
          ? "键鼠联动（实时敲键盘 / 动鼠标）"
          : "键鼠联动（待授权，勾选后去系统设置）",
      type: "checkbox",
      enabled: inputHookAvailable,
      checked: settings.enableInputLink && inputHookRunning,
      click: (item) => setInputLink(item.checked),
    },
    { label: "辅助功能授权…", click: () => openAccessibilitySettings() },
    {
      label: "悬停语音（鼠标移上去说一句 + 字幕）",
      type: "checkbox",
      checked: settings.loopVoice,
      click: (item) => setVoiceLoop(item.checked),
    },
    {
      label: "摸鱼模式（手动切换，播一句语音）",
      type: "checkbox",
      checked: settings.fishing,
      click: (item) => setFishing(item.checked),
    },
    {
      label: "缩放",
      submenu: [0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((pct) => ({
        label: `${Math.round(pct * 100)}%`,
        type: "checkbox",
        checked: Math.abs(scaleOf() - pct) < 0.01,
        click: () => setScale(pct),
      })),
    },
    { label: "角色与换装", submenu: buildSkinSubmenu() },
    { label: "表情包", submenu: buildStickerSubmenu() },
    { type: "separator" },
    { label: "回到右下角", click: () => resetPosition() },
    {
      label: "开机自启",
      type: "checkbox",
      checked: isAutoStartEnabled(),
      click: (item) => setAutoStart(item.checked),
    },
    { label: "打开皮肤目录", click: () => shell.openPath(USER_SKINS) },
    { label: "重新加载皮肤", click: () => reloadSkins() },
    { type: "separator" },
    { label: `关于 ${APP_NAME} 1.0 版`, click: () => shell.openPath(USER_DATA) },
    { label: "退出", click: () => app.quit() },
  ];
}

function rebuildMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(buildMenuTemplate()));
}

function showMenuAtCursor() {
  const menu = Menu.buildFromTemplate(buildMenuTemplate());
  menu.popup({ window: win || undefined });
}

// ---------------- 托盘 ----------------

function trayImage() {
  const candidates = ["trayTemplate.png"];
  for (const name of candidates) {
    const p = path.join(ASSETS_DIR, name);
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) {
        img.setTemplateImage(true);
        return img;
      }
    }
  }
  return nativeImage.createEmpty();
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip(`${APP_NAME} 1.0 版`);
  tray.setContextMenu(Menu.buildFromTemplate(buildMenuTemplate()));
  tray.on("click", () => showMenuAtCursor());
}

// ---------------- 启动 ----------------

app.on("second-instance", () => showPet());

app.whenReady().then(async () => {
  ensureUserSkins();

  try {
    port = await startServer();
    log("server on 127.0.0.1:" + port);
  } catch (err) {
    log("server failed: " + err.message);
  }

  // 原生钩子只在模块存在时启用；没授权时静默失败，等用户主动勾选再弹引导
  const hook = initInputHook();
  if (hook) {
    inputHookAvailable = hook.available;
    if (settings.enableInputLink && inputHookAvailable) startInputHook(true);
  }

  createWindow();
  createTray();
  startCursorWatcher();

  // QA 自检：设了 PET_SHOT 就把窗口内容抓成 PNG 后退出（不需要录屏权限）
  if (process.env.PET_SHOT) {
    const shotPath = process.env.PET_SHOT;
    const sticker = process.env.PET_SHOT_STICKER || "";
    setTimeout(() => {
      if (sticker) sendToWeb({ type: "sticker", id: sticker, duration: 60000 });
    }, 1800);
    setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.mkdirSync(path.dirname(shotPath), { recursive: true });
        fs.writeFileSync(shotPath, img.toPNG());
        log("shot saved " + shotPath);
      } catch (err) {
        log("shot failed " + err.message);
      }
      app.quit();
    }, sticker ? 3200 : 2600);
  }

  app.on("activate", () => {
    if (!win) createWindow();
    else showPet();
  });
});

app.on("window-all-closed", () => {
  /* 桌宠靠托盘常驻，不随窗口关闭退出 */
});

app.on("before-quit", () => {
  savePosition();
  if (cursorTimer) clearInterval(cursorTimer);
  if (inputHook) inputHook.stop();
  if (tray) tray.destroy();
});

// 避免 sandbox 下 preload 找不到 electron 模块
app.on("web-contents-created", (_e, contents) => {
  contents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) event.preventDefault();
  });
});