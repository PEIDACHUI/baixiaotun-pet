/**
 * 桌宠渲染器
 * ------------------------------------------------------------------
 * 一帧的顺序和原版一致：
 *   1) 角色立绘（站在桌沿后面，脚被键盘挡住）
 *   2) 等距 3D 键盘（键帽按压、闪烁、键帽气泡）
 *   3) 等距 3D 鼠标（跟着真实光标走、按键下陷、滚轮翻动）
 *
 * 动作同步：
 *   - 敲键盘：角色切到「敲击」表情并随节奏上下抖，打字越快抖得越厉害
 *   - 动鼠标：角色朝光标方向偏头/侧身，鼠标停下后再慢慢回正
 *   - 点鼠标：一次小回弹；滚轮：轻微前后晃
 */
import { Desk, PET_FOOT_Y, STAGE } from "./desk.js";

const CONTENT_CACHE = new WeakMap();
const PET_HEIGHT = 306;

/** 量一次图片真实内容框，避免透明边距把人物缩小 */
function contentBox(image) {
  if (CONTENT_CACHE.has(image)) return CONTENT_CACHE.get(image);
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);

  let minX = image.width;
  let minY = image.height;
  let maxX = 0;
  let maxY = 0;
  const rows = [];

  try {
    const data = ctx.getImageData(0, 0, image.width, image.height).data;
    for (let y = 0; y < image.height; y += 2) {
      let rowMin = image.width;
      let rowMax = 0;
      for (let x = 0; x < image.width; x += 2) {
        if (data[(y * image.width + x) * 4 + 3] > 16) {
          if (x < rowMin) rowMin = x;
          if (x > rowMax) rowMax = x;
        }
      }
      if (rowMax > rowMin) {
        rows.push({ y, min: rowMin, max: rowMax });
        if (rowMin < minX) minX = rowMin;
        if (rowMax > maxX) maxX = rowMax;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  } catch {
    minX = 0;
    minY = 0;
    maxX = image.width;
    maxY = image.height;
    rows.length = 0;
  }

  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = image.width;
    maxY = image.height;
  }

  // 用脚部那一小段的中心当锚点：手里拿着道具（比如鱼）时不会把角色带偏
  let anchorX = (minX + maxX) / 2;
  if (rows.length) {
    const bandStart = maxY - (maxY - minY) * 0.08;
    const band = rows.filter((row) => row.y >= bandStart);
    if (band.length) {
      const lo = Math.min(...band.map((row) => row.min));
      const hi = Math.max(...band.map((row) => row.max));
      anchorX = (lo + hi) / 2;
    }
  }

  const box = { x: minX, y: minY, width: maxX - minX, height: maxY - minY, anchorX };
  CONTENT_CACHE.set(image, box);
  return box;
}

export class PetRenderer {
  constructor(canvas, skin, input) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { willReadFrequently: true });
    this.skin = skin;
    this.input = input;
    this.desk = new Desk();
    this.outfit = null;
    this.expression = "idle";
    this.expressionUntil = 0;
    this.blinking = false;
    this.blinkUntil = 0;
    this.blinkNext = 0;
    this.blinkChain = 0;
    this.bounce = 0;
    this.lean = 0;
    this.wheelTilt = 0;
    this.lastKeyAt = 0;
    this.dpr = Math.max(1, window.devicePixelRatio || 1);
    this._raf = null;
    this._start = performance.now();
    this.paw = null;
    this.hand = null;
    this.petting = false;
    this.petStart = 0;
    this.lastHeartAt = 0;
    this.hearts = [];
    this.layout = null;
    this.sticker = null;

    const paw = new Image();
    paw.onload = () => {
      this.paw = paw;
      this.desk.setPaw(paw);
    };
    paw.src = "./paw.png";

    const hand = new Image();
    hand.onload = () => {
      this.hand = hand;
    };
    hand.src = "./hand.png";

    this.resize();
  }

  resize() {
    const width = this.skin?.canvas?.width ?? STAGE.width;
    const height = this.skin?.canvas?.height ?? STAGE.height;
    this.dpr = Math.max(1, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.logical = { width, height };
  }

  setOutfit(outfitId) {
    const outfit = this.skin.getOutfit(outfitId);
    if (!outfit) return null;
    this.outfit = outfit;
    return outfit;
  }

  setExpression(name, duration = 0) {
    if (!name) return;
    this.expression = name;
    this.expressionUntil = duration > 0 ? performance.now() + duration : 0;
  }

  bump(power = 1) {
    this.bounce = 9 * power;
  }

  /** 抚摸状态：按住脑袋时为 true，切笑脸 + 手伸下来摸 */
  setPetting(on) {
    const next = !!on;
    if (this.petting === next) return;
    this.petting = next;
    if (next) {
      this.expression = "happy";
      this.expressionUntil = 0;
      this.petStart = performance.now();
      this.lastHeartAt = 0;
      this.hearts = [];
    } else {
      this.expression = "idle";
      this.expressionUntil = 0;
    }
  }

  /** 弹一张表情包贴纸：出现在脑袋旁边，先弹一下再淡出 */
  showSticker(image, duration = 2800) {
    if (!image) return;
    this.sticker = {
      image,
      at: performance.now(),
      dur: Math.max(1200, duration),
      side: this._lastStickerSide === 1 ? -1 : 1,   // 左右交替，连续弹不会叠在一起
      rot: 0,
    };
    this._lastStickerSide = this.sticker.side;
    this.sticker.rot = this.sticker.side * (0.05 + Math.random() * 0.045);
  }

  start() {
    const loop = () => {
      this.draw();
      this._raf = requestAnimationFrame(loop);
    };
    if (!this._raf) this._raf = requestAnimationFrame(loop);
  }

  stop() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  currentFrame(typing) {
    const outfit = this.outfit;
    if (!outfit) return null;
    if (typing && outfit.frames.type) return outfit.frames.type;
    // 待机自动眨眼：不打断其它表情
    if (this.blinking && outfit.frames.blink && this.expression === "idle" && !this.petting) {
      return outfit.frames.blink;
    }
    return outfit.frames[this.expression] || outfit.frames.idle || outfit.frames.blink || null;
  }

  draw() {
    const ctx = this.ctx;
    const { width, height } = this.logical;
    const now = performance.now();
    const input = this.input;

    if (!this.outfit) return;
    if (this.expressionUntil && now > this.expressionUntil) {
      this.expression = "idle";
      this.expressionUntil = 0;
    }

    // 待机自动眨眼：每次约 140ms，间隔 2.4~6 秒随机，偶尔连眨两下
    if (!this.blinkNext) this.blinkNext = now + 2000 + Math.random() * 2400;
    if (now >= this.blinkNext) {
      const chained = this.blinkChain > 0;
      this.blinkUntil = now + 140;
      if (!chained && Math.random() < 0.35) {
        this.blinkChain = 1;
        this.blinkNext = now + 420;   // 连眨第二下
      } else {
        this.blinkChain = 0;
        this.blinkNext = now + 2400 + Math.random() * 3600;
      }
    }
    this.blinking = now < this.blinkUntil;

    input?.tick(now);

    // ---- 姿态合成 ----
    const typing = input ? input.typing : 0;
    const typingFrame = typing > 0.12;

    const breath = Math.sin((now - this._start) / 620) * 2;
    this.bounce *= 0.86;
    if (Math.abs(this.bounce) < 0.2) this.bounce = 0;

    const strike = typingFrame ? Math.abs(Math.sin((now - input.lastKeyAt) / 55)) * (1.2 + 5.5 * typing) : 0;

    const wantLean = input && input.mouseActive ? (input.nx - 0.5) * 2 * 6 : 0;
    this.lean += (wantLean - this.lean) * 0.12;

    this.wheelTilt *= 0.9;
    if (Math.abs(this.wheelTilt) < 0.05) this.wheelTilt = 0;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // ---- 1) 角色 ----
    const petting = this.petting;
    const petT = petting ? (now - this.petStart) / 1000 : 0;
    const petSway = petting ? Math.sin(petT * 4.4) : 0;

    const frame = this.currentFrame(petting ? false : typingFrame);
    if (frame) {
      const box = contentBox(frame);
      const scale = PET_HEIGHT / box.height;
      const drawW = box.width * scale;
      const drawH = box.height * scale;
      const footX = width / 2 + this.lean;
      const footY = PET_FOOT_Y + breath - this.bounce - strike + (petting ? 2 : 0);
      const left = footX - (box.anchorX - box.x) * scale;

      this.layout = { left, top: footY - drawH, width: drawW, height: drawH };

      ctx.save();
      ctx.translate(footX, footY);
      ctx.rotate(this.wheelTilt * 0.012 + petSway * 0.016);
      if (petting) ctx.scale(1 + petSway * 0.006, 1 - petSway * 0.004);
      ctx.drawImage(
        frame,
        box.x, box.y, box.width, box.height,
        left - footX, -drawH, drawW, drawH
      );
      ctx.restore();
    }

    if (petting) this.drawPetting(ctx, now, petT);

    // ---- 2) 键盘 / 3) 鼠标 / 键帽气泡 ----
    if (input) {
      this.desk.moveMouse(input.nx, input.ny);
      this.desk.draw(ctx, input, now);
    }

    // ---- 4) 表情包贴纸（画在最上层）----
    this.drawSticker(ctx, now);
  }

  /** 表情包：圆角白卡 + 投影 + 弹出回弹，位置贴着脑袋左右侧 */
  drawSticker(ctx, now) {
    const s = this.sticker;
    if (!s || !this.layout) return;

    const t = (now - s.at) / 1000;
    const dur = s.dur / 1000;
    if (t >= dur) {
      this.sticker = null;
      return;
    }

    const { width } = this.logical;
    const size = 144;
    const half = size / 2;

    // 弹出：0.32s 内从 0.6 弹到 1（带一点过冲）
    const pin = Math.min(1, t / 0.32);
    const ease = 1 + 2.2 * Math.pow(pin - 1, 3) + 1.2 * Math.pow(pin - 1, 2);
    const scale = 0.58 + 0.42 * ease;

    // 透明度：进场 0.14s，退场最后 0.45s
    let alpha = Math.min(1, t / 0.14);
    const left = dur - t;
    if (left < 0.45) alpha = Math.min(alpha, Math.max(0, left / 0.45));

    const bob = Math.sin(t * 3.2) * 3;
    const edge = 4;
    // 贴在脑袋侧面：内边距让开角色轮廓，不遮脸
    const petHalf = (this.layout.width || 220) / 2;
    let cx = width / 2 + s.side * (petHalf + half * 0.95);
    cx = Math.max(half + edge, Math.min(width - half - edge, cx));
    const cy = this.layout.top + half * 0.82 + bob;

    const radius = 26 * (size / 500);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(s.rot);
    ctx.scale(scale, scale);

    // 投影：贴在桌面上的纸片感
    ctx.shadowColor = "rgba(28, 20, 14, 0.34)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;

    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(-half, -half, size, size, radius);
    } else {
      ctx.rect(-half, -half, size, size);
    }
    ctx.fillStyle = "#fffdf8";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // 贴纸本体（圆角裁切，压掉原图那圈灰白边）
    ctx.save();
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(-half, -half, size, size, radius);
    } else {
      ctx.rect(-half, -half, size, size);
    }
    ctx.clip();
    ctx.drawImage(s.image, -half + 1, -half + 1, size - 2, size - 2);
    ctx.restore();

    // 描边：让白卡跟浅色壁纸也能分得开
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(-half, -half, size, size, radius);
    } else {
      ctx.rect(-half, -half, size, size);
    }
    ctx.strokeStyle = "rgba(70, 52, 36, 0.16)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.restore();
  }

  /** 抚摸表现：手从上方伸下来来回摸 + 头顶冒小爱心 */
  drawPetting(ctx, now, t) {
    const layout = this.layout;
    if (!layout) return;

    const cx = layout.left + layout.width / 2;
    const headTop = layout.top;

    if (this.hand) {
      const handW = 78;
      const handH = handW * (this.hand.height / this.hand.width);
      const sway = Math.sin(t * 4.4) * 5;
      const bottom = headTop + layout.height * 0.26;
      ctx.save();
      ctx.globalAlpha = 0.97;
      ctx.translate(cx + sway, bottom - handH);
      ctx.rotate(-0.1 + Math.sin(t * 4.4) * 0.035);
      ctx.drawImage(this.hand, -handW / 2, 0, handW, handH);
      ctx.restore();
    } else {
      // 没手部素材时的兜底：头顶三道抚摸弧线
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      for (let i = 0; i < 3; i++) {
        const phase = t * 4.4 + i * 0.9;
        const x = cx - 22 + i * 22 + Math.sin(phase) * 5;
        const y = headTop + 10 + Math.cos(phase) * 3;
        ctx.beginPath();
        ctx.arc(x, y, 9, -Math.PI * 0.75, -Math.PI * 0.25);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 爱心：画在手的上层，往头两侧飘
    if (now - this.lastHeartAt > 420) {
      this.lastHeartAt = now;
      const side = Math.random() > 0.5 ? 1 : -1;
      this.hearts.push({
        x: cx + side * (74 + Math.random() * 26),
        y: headTop + 52 + Math.random() * 40,
        t: now,
      });
    }
    this.hearts = this.hearts.filter((heart) => now - heart.t < 1200);
    for (const heart of this.hearts) {
      const p = (now - heart.t) / 1200;
      const s = 7 * (1 - p * 0.35);
      const hx = heart.x + Math.sin(p * 6) * 4;
      const hy = heart.y - p * 48;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - p) * 1.15);
      ctx.fillStyle = "#ff5f86";
      ctx.beginPath();
      ctx.moveTo(hx, hy + s * 0.3);
      ctx.bezierCurveTo(hx, hy, hx - s, hy - s * 0.2, hx - s, hy + s * 0.35);
      ctx.bezierCurveTo(hx - s, hy + s * 0.9, hx, hy + s * 1.2, hx, hy + s * 1.45);
      ctx.bezierCurveTo(hx, hy + s * 1.2, hx + s, hy + s * 0.9, hx + s, hy + s * 0.35);
      ctx.bezierCurveTo(hx + s, hy - s * 0.2, hx, hy, hx, hy + s * 0.3);
      ctx.fill();
      ctx.restore();
    }
  }

  /** 命中判定：这一下是不是按在脑袋上 */
  headHitTest(clientX, clientY) {
    if (!this.layout) return false;
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * this.logical.width;
    const y = ((clientY - rect.top) / rect.height) * this.logical.height;
    const { left, top, width: w, height: h } = this.layout;
    const inside =
      x >= left + w * 0.1 && x <= left + w * 0.9 && y >= top - 10 && y <= top + h * 0.44;
    return inside && this.hitTest(clientX, clientY);
  }

  /** 像素级命中：透明区域算没点中 */
  hitTest(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * this.canvas.width;
    const y = ((clientY - rect.top) / rect.height) * this.canvas.height;
    if (x < 0 || y < 0 || x >= this.canvas.width || y >= this.canvas.height) return false;
    try {
      const data = this.ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
      return data[3] > 12;
    } catch {
      return true;
    }
  }
}