import { post, onHostMessage, isHost } from "./bridge.js";
import { Skin } from "./skin.js";
import { PetRenderer } from "./pet.js";
import { Bubble } from "./bubble.js";
import { InputState, attachLocalInput } from "./input.js";
import { attachInteraction } from "./interaction.js";
import { VoiceLoop } from "./voice.js";

const state = {
  skinId: "sample",
  outfitId: "",
  scale: 1,
  skins: [],
  muted: false,
  skin: null,
  renderer: null,
  loopEnabled: true,
  voiceLoop: null,
  fishing: false,
  hasHostCursor: false,
};

const canvas = document.getElementById("pet");
const bubble = new Bubble(document.getElementById("bubble"));
const input = new InputState();

let audio = null;
let idleTimer = null;
let blinkTimer = null;

const pick = (list) => (Array.isArray(list) && list.length ? list[Math.floor(Math.random() * list.length)] : "");

function playVoice(kind = "click") {
  if (state.muted || !state.skin) return;
  const pool = state.skin.voice?.[kind];
  const path = pick(pool);
  if (!path) return;
  try {
    if (!audio) audio = new Audio();
    audio.src = new URL(path, state.skin.baseUrl).href;
    audio.volume = 0.9;
    audio.play().catch(() => {});
  } catch {
    /* 音频缺失或浏览器策略拦截，静默跳过 */
  }
}

function say(kind = "click", duration = 2600) {
  if (!state.skin) return;
  const text = pick(state.skin.lines?.[kind]);
  if (text) bubble.show(text, duration);
  playVoice(kind);
}

// ---------------- 循环语音 ----------------

function setupVoiceLoop(skin) {
  state.voiceLoop?.stop();
  state.voiceLoop = null;

  const config = skin?.manifest?.voiceLoop;
  if (!config || !Array.isArray(config.items) || !config.items.length) return;

  state.voiceLoop = new VoiceLoop(skin.baseUrl, config, {
    onSay: (text, duration) => {
      if (state.muted) return;
      bubble.show(text, Math.min(duration, 6000));
    },
  });
  if (state.loopEnabled) state.voiceLoop.start(2600);
}

function setVoiceLoop(on) {
  state.loopEnabled = !!on;
  if (!state.voiceLoop) return;
  state.voiceLoop.enabled = !!on;
  if (on) state.voiceLoop.start(600);
  else state.voiceLoop.stop();
}

// ---------------- 悬停语音（鼠标移到角色身上说一句） ----------------

let hoveringPet = false;

function hoverVoice(over) {
  if (over === hoveringPet) return;
  hoveringPet = over;
  document.body.style.cursor = over ? "grab" : "default";
  if (!over || state.fishing) return;

  const played = state.voiceLoop?.playNextOnce();
  if (played) {
    state.renderer.setExpression("happy", 1100);
    state.renderer.bump(0.6);
    if (Math.random() < 0.3) showSticker("smug", 2400, true);
  }
}

// ---------------- 摸鱼模式（右键菜单手动切换） ----------------

function setFishing(on) {
  const cfg = state.skin?.manifest?.fishing || {};
  state.fishing = !!on;

  if (state.fishing) {
    state.voiceLoop?.setResting(true);
    showSticker("snack", 3200);
    const total = state.voiceLoop?.items.length || 0;
    const idx = Number.isInteger(cfg.itemIndex) ? cfg.itemIndex : total - 1;
    if (state.voiceLoop && idx >= 0 && idx < total) {
      state.voiceLoop.playOnce(idx);
      state.renderer?.setExpression("happy", 1800);
    } else {
      bubble.show(cfg.text || "摸鱼中……", 2600);
      state.renderer?.setExpression("happy", 1800);
    }
  } else {
    state.voiceLoop?.setResting(false);
    state.renderer?.setExpression("idle", 0);
  }
}

// ---------------- 皮肤 / 换装 ----------------

async function applySkin(skinId, outfitId) {
  try {
    const skin = await Skin.load(skinId || state.skinId);
    state.skin = skin;
    state.skinId = skin.id;

    if (!state.renderer) {
      state.renderer = new PetRenderer(canvas, skin, input);
      state.renderer.start();
      wireInteraction();
      wireInput();
    } else {
      state.renderer.skin = skin;
      state.renderer.resize();
    }

    const target = skin.getOutfit(outfitId) || skin.getOutfit(skin.defaultOutfit);
    if (target) {
      state.renderer.setOutfit(target.id);
      state.outfitId = target.id;
    }
    setupVoiceLoop(skin);
    scheduleBlink();
    scheduleIdle();

    // 换好皮肤后弹一张应景的：饭点饿了 / 傍晚下班 / 十号发工资
    setTimeout(() => {
      const seasonal = seasonalSticker();
      if (seasonal) showSticker(seasonal, 3200);
    }, 1400);
  } catch (err) {
    bubble.show(`皮肤加载失败：${skinId}`, 4000);
    console.error(err);
  }
}

// ---------------- 表情包贴纸 ----------------

let lastStickerAt = 0;

function stickerById(id) {
  return state.skin?.stickers?.find((item) => item.id === id) || null;
}

/** 弹一张表情包；auto=true 时受冷却限制，避免一直蹦 */
function showSticker(id, duration = 2800, auto = false) {
  if (!state.renderer) return false;
  const all = state.skin?.stickers || [];
  if (!all.length) return false;
  if (auto && performance.now() - lastStickerAt < 6000) return false;
  const sticker = id && id !== "random" ? stickerById(id) : all[Math.floor(Math.random() * all.length)];
  if (!sticker) return false;
  lastStickerAt = performance.now();
  state.renderer.showSticker(sticker.image, duration);
  return true;
}

/** 按当前时间挑一张“应景”的：饭点饿了、傍晚下班、每月十号发工资 */
function seasonalSticker() {
  const now = new Date();
  const hour = now.getHours();
  if (now.getDate() === 10 && hour >= 9 && hour < 12) return "salary";
  if (hour >= 11 && hour < 13) return "hungry";
  if (hour >= 18 && hour < 20) return "rush";
  if (hour >= 23 || hour < 6) return "sleepy";
  return "";
}

function changeOutfit(outfitId) {
  if (!state.renderer || !state.skin) return;
  const outfit = state.renderer.setOutfit(outfitId);
  if (!outfit) return;
  state.outfitId = outfit.id;
  state.renderer.setExpression("happy", 900);
  say("outfit", 2200);
  if (isHost) post({ type: "outfit", skin: state.skinId, outfit: outfit.id });
}

// ---------------- 表情节奏 ----------------

function scheduleBlink() {
  clearTimeout(blinkTimer);
  const delay = 2600 + Math.random() * 4200;
  blinkTimer = setTimeout(() => {
    if (state.renderer && state.renderer.expression === "idle") {
      state.renderer.setExpression("blink", 160);
    }
    scheduleBlink();
  }, delay);
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  const delay = 45000 + Math.random() * 45000;
  idleTimer = setTimeout(() => {
    say("idle", 3000);
    // 长时间没人理 → 困了
    showSticker("sleepy", 3200, true);
    scheduleIdle();
  }, delay);
}

// ---------------- 键鼠联动 ----------------

function wireInput() {
  let burstStart = 0;
  let burstCount = 0;
  let lastPartyAt = 0;

  input.onKeyStrike = (code, at) => {
    if (!state.renderer) return;
    // 每个键帽都在键盘上方弹一个气泡，快速连打时会自动排布
    state.renderer.desk.pushKeyBubble(code);
    state.renderer.bump(0.18);
    if (Math.random() < 0.06) say("type", 1600);

    // 一小段时间内猛敲键盘 → 判定成「开黑」
    const now = performance.now();
    if (!burstStart || now - burstStart > 4000) {
      burstStart = now;
      burstCount = 0;
    }
    burstCount += 1;
    if (burstCount >= 42 && (!lastPartyAt || now - lastPartyAt > 90000)) {
      lastPartyAt = now;
      burstCount = 0;
      // 「开黑」是明确的强事件，不受随机冷却限制
      if (showSticker("party", 3000)) state.renderer.setExpression("happy", 1200);
    }
  };
  input.onMouseStrike = () => {
    state.renderer?.bump(0.5);
  };
  input.onWheel = () => {
    if (state.renderer) state.renderer.wheelTilt = (Math.random() > 0.5 ? 1 : -1) * 1;
  };
  // 预览模式没有宿主钩子，用页面事件顶上
  if (!isHost) attachLocalInput(input);
}

// ---------------- 交互 ----------------

function wireInteraction() {
  attachInteraction(canvas, state.renderer, {
    onClick: (event) => {
      // 点在键盘上 → 当成敲这个键（和原版一样可以手点键盘）
      const logical = state.renderer.logical;
      const rect = canvas.getBoundingClientRect();
      const sx = ((event.clientX - rect.left) / rect.width) * logical.width;
      const sy = ((event.clientY - rect.top) / rect.height) * logical.height;
      const code = state.renderer.desk.keyAt(sx, sy);
      if (code) {
        input.keyDown(code);
        setTimeout(() => input.keyUp(code), 90);
        return;
      }

      state.renderer.setExpression("happy", 1000);
      state.renderer.bump(1);
      say("click", 2600);
      // 点一下：多半来张「得意」，其余随机蹦一张（手动点击不套冷却）
      if (Math.random() < 0.45) showSticker("smug", 2400);
      else showSticker("", 2400);
    },
    onDragStart: () => {
      state.renderer.setExpression("shy", 0);
      say("drag", 2000);
    },
    onPetStart: () => {
      state.renderer.setPetting(true);
      say("pet", 1800);
      showSticker("smug", 2800, true);
    },
    onPetEnd: () => {
      state.renderer.setPetting(false);
    },
    onDragEnd: () => {
      state.renderer.setExpression("idle", 0);
    },
    onHover: (_event, over) => {
      if (state.hasHostCursor) return;
      document.body.style.cursor = over ? "grab" : "default";
    },
    onHoverEnter: () => {
      if (state.hasHostCursor) return;
      hoverVoice(true);
    },
    onHoverLeave: () => {
      if (state.hasHostCursor) return;
      hoverVoice(false);
    },
  });
}

// ---------------- 与宿主同步 ----------------

onHostMessage((msg) => {
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "init":
      state.skins = msg.skins || [];
      state.scale = msg.scale ?? 1;
      if (typeof msg.inputLink === "boolean") input.enabled = msg.inputLink;
      if (typeof msg.voiceLoop === "boolean") state.loopEnabled = msg.voiceLoop;
      applySkin(msg.skinId || state.skinId, msg.outfitId).then(() => {
        if (msg.fishing) setFishing(true);
      });
      break;
    case "input":
      input.applyEvent(msg);
      break;
    case "cursor": {
      // 宿主全局轮询来的真实光标位置（窗口内归一化坐标）→ 像素命中判断悬停
      state.hasHostCursor = true;
      const rect = canvas.getBoundingClientRect();
      const hit =
        !!msg.on && !!state.renderer?.hitTest(msg.nx * rect.width, msg.ny * rect.height);
      hoverVoice(hit);
      break;
    }
    case "fishing":
      setFishing(!!msg.on);
      break;
    case "inputLink":
      input.enabled = !!msg.on;
      bubble.show(msg.on ? "键鼠联动已开启" : "键鼠联动已关闭", 1400);
      break;
    case "voiceLoop":
      setVoiceLoop(!!msg.on);
      bubble.show(msg.on ? "悬停语音已开启" : "悬停语音已关闭", 1400);
      break;
    case "visible":
      state.voiceLoop?.setSuspended(!msg.on);
      break;
    case "outfit":
      if (msg.skin && msg.skin !== state.skinId) applySkin(msg.skin, msg.outfit);
      else changeOutfit(msg.outfit);
      break;
    case "sticker":
      // 托盘菜单「表情包」手动弹：id 为空则随机
      showSticker(msg.id || "random", msg.duration || 3200);
      break;
    case "scale":
      state.scale = msg.value;
      break;
    case "passthrough":
      document.body.style.cursor = msg.on ? "default" : "";
      break;
    case "reload":
      if (state.skinId) applySkin(state.skinId, state.outfitId);
      break;
    case "mute":
      state.muted = !!msg.on;
      state.voiceLoop?.setMuted(state.muted);
      break;
  }
});

// ---------------- 启动 ----------------

post({ type: "ready" });

// 预览模式（直接用浏览器打开 web/index.html）：加载 sample 皮肤，便于调样式
if (!isHost) {
  applySkin("sample", "");
}

window.addEventListener("resize", () => state.renderer?.resize());

// 快捷键：M 静音、R 重载皮肤（预览和实机都能用）
window.addEventListener("keydown", (event) => {
  if (event.key === "m") {
    state.muted = !state.muted;
    state.voiceLoop?.setMuted(state.muted);
    bubble.show(state.muted ? "已静音" : "已开启声音", 1200);
  }
  if (event.key === "r") applySkin(state.skinId, state.outfitId);
});

// 自动播放被拦时，等第一次真实点击/按键把循环接上
const resumeVoice = () => state.voiceLoop?.retry();
window.addEventListener("pointerdown", resumeVoice);
window.addEventListener("keydown", resumeVoice);
