/**
 * 等距 3D 键盘 + 鼠标（原版那个「圆形工具」效果）
 * ------------------------------------------------------------------
 * 舞台坐标系和原版一致：560×460，键盘面板在 (132, 318)，尺寸 296×76，
 * 用弱透视投影把桌面平面 (x, y, z) 投到屏幕上，键帽按下时 z 从 12.2 落到 10.1。
 *
 * 联动链路：
 *   宿主全局钩子 → input 消息 → InputState → 本模块每帧读状态
 *   真键盘按下 → 对应键帽下去 + 头顶弹出键帽气泡
 *   真鼠标移动 → 桌面上的 3D 鼠标跟着走，角色视线/身体跟着偏
 *   左右键 / 滚轮 → 鼠标按键下陷、滚轮翻动
 */

// 原版几何常量
export const STAGE = { width: 560, height: 440 };
const DECK = { x: 132, y: 298, width: 296, height: 76 };
const KB_CX = DECK.x + DECK.width / 2;
const KB_BOTTOM = DECK.y + DECK.height;
const PLATE_Z = 8;
const KEY_Z = 12.2;
const DIST = 540;
const FLATTEN = 0.68;
const HORIZON = DECK.y + 12;

const ROW_PITCH = 12.6;
const KEY_H = 10.4;
const KEY_INSET = 6;

/** 桌宠的脚站在键盘前沿稍后一点，键盘会盖住脚踝 */
export const PET_FOOT_Y = DECK.y + 42;

/** 鼠标可以在桌面这块区域里游走（世界坐标） */
const MOUSE_BOUNDS = { left: 66, right: 116, top: 312, bottom: 350 };
const MOUSE_HOME = { x: MOUSE_BOUNDS.left, y: (MOUSE_BOUNDS.top + MOUSE_BOUNDS.bottom) / 2 };

const ACCENT = "#ff8a3d";

// ---------------- 投影 ----------------

/** 世界坐标 → 屏幕坐标 */
export function project(x, y, z = 0) {
  const k = DIST / (DIST + KB_BOTTOM - y);
  return {
    x: KB_CX + (x - KB_CX) * k,
    y: HORIZON + (y - DECK.y) * FLATTEN * k - z * k,
  };
}

/** 屏幕坐标 → 桌面坐标（反投影，用来把真实鼠标位置落到桌面上） */
export function unproject(screenX, screenY) {
  const dy = screenY - HORIZON;
  const y = DECK.y + (dy * (DIST + DECK.height)) / (DIST * FLATTEN + dy);
  const x = KB_CX + ((screenX - KB_CX) * (DIST + KB_BOTTOM - y)) / DIST;
  return { x, y };
}

function quad(x, y, width, height, z) {
  return [project(x, y, z), project(x + width, y, z), project(x + width, y + height, z), project(x, y + height, z)];
}

/** 圆角多边形（和原版一样用 arcTo 走一圈） */
function rounded(points, radius) {
  const path = new Path2D();
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const last = mid(points[points.length - 1], points[0]);
  path.moveTo(last.x, last.y);
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = mid(current, points[(i + 1) % points.length]);
    path.arcTo(current.x, current.y, next.x, next.y, radius);
    path.lineTo(next.x, next.y);
  }
  path.closePath();
  return path;
}

// ---------------- 键盘布局 ----------------

const ROWS = [
  [["Escape", "esc"], ..."1234567890".split("").map((d) => [`Digit${d}`, d]), ["Minus", "-"], ["Equal", "="], ["Backspace", "⌫", 1.8]],
  [["Tab", "⇥", 1.35], ..."QWERTYUIOP".split("").map((c) => [`Key${c}`, c]), ["BracketLeft", "["], ["BracketRight", "]"], ["Backslash", "\\", 1.45]],
  [["CapsLock", "⇪", 1.7], ..."ASDFGHJKL".split("").map((c) => [`Key${c}`, c]), ["Semicolon", ";"], ["Quote", "'"], ["Enter", "↵", 2.1]],
  [["ShiftLeft", "⇧", 2.15], ..."ZXCVBNM".split("").map((c) => [`Key${c}`, c]), ["Comma", ","], ["Period", "."], ["Slash", "/"], ["ShiftRight", "⇧", 2.65]],
  [["ControlLeft", "ctrl", 1.35], ["AltLeft", "alt", 1.2], ["MetaLeft", "win", 1.35], ["Space", "", 5.5], ["MetaRight", "fn", 1.3], ["AltRight", "alt", 1.2], ["ControlRight", "ctrl", 1], ["ArrowLeft", "←", 1], ["ArrowUp", "↑", 1], ["ArrowRight", "→", 1]],
];

const SPECIAL = new Set(["Escape", "Enter", "Space"]);

function buildLayout() {
  const usable = Math.max(1, DECK.width - KEY_INSET * 2);
  const keys = [];

  ROWS.forEach((row, rowIndex) => {
    const totalUnits = row.reduce((sum, item) => sum + (item[2] ?? 1), 0);
    const unit = usable / totalUnits;
    let cursor = 0;

    for (const [code, label, units = 1] of row) {
      const width = units * unit - 2;
      const x = DECK.x + KEY_INSET + cursor * unit;
      const y = DECK.y + KEY_INSET + rowIndex * ROW_PITCH;
      cursor += units;

      // 下方向键在原版里是上下两个半高的键，这里保持一样
      if (code === "ArrowUp") {
        keys.push(makeKey("ArrowUp", "↑", x, y, width, 4.8));
        keys.push(makeKey("ArrowDown", "↓", x, y + 5.6, width, 4.8));
      } else if (code === "ArrowDown") {
        continue;
      } else {
        keys.push(makeKey(code, label, x, y, width, KEY_H));
      }
    }
  });

  return keys;
}

function makeKey(code, label, x, y, width, height) {
  return { code, label, x, y, width, height, pressedLift: KEY_Z - 2.1 };
}

function capGeometry(key, pressed) {
  const inset = 1.15;
  const topZ = pressed ? key.pressedLift : KEY_Z;
  const padY = Math.min(1.05, key.height * 0.12);
  const base = quad(key.x, key.y, key.width, key.height, PLATE_Z);
  const top = quad(key.x + inset, key.y + padY, key.width - inset * 2, key.height - padY * 2, topZ);

  const cx = key.x + key.width / 2;
  const cy = key.y + key.height / 2;
  const center = project(cx, cy, topZ);
  const right = project(cx + 1, cy, topZ);
  const down = project(cx, cy + 1, topZ);

  return {
    skirt: rounded([top[0], top[1], base[1], base[2], base[3], base[0]], 0.75),
    front: rounded([top[3], top[2], base[2], base[3]], 0.55),
    top: rounded(top, 0.9),
    center,
    xx: right.x - center.x,
    xy: right.y - center.y,
    yx: down.x - center.x,
    yy: down.y - center.y,
  };
}

const LABELS = { Space: "␣", MouseLeft: "左键", MouseRight: "右键", MouseMiddle: "中键", WheelUp: "↑ 滚轮", WheelDown: "↓ 滚轮" };

export class Desk {
  constructor() {
    this.keys = buildLayout();
    this.keyMap = new Map(this.keys.map((key) => [key.code, key]));
    this.caps = [...this.keys]
      .sort((a, b) => a.y - b.y)
      .map((key) => ({ key, up: capGeometry(key, false), down: capGeometry(key, true) }));

    const floorPlane = quad(DECK.x, DECK.y, DECK.width, DECK.height, PLATE_Z);
    const floorBase = quad(DECK.x, DECK.y, DECK.width, DECK.height, 0);
    this.floorEdge = rounded([floorPlane[0], floorPlane[1], floorPlane[2], floorBase[2], floorBase[3], floorPlane[3]], 3.6);
    this.floorTop = rounded(floorPlane, 3.6);
    this.plate = rounded(quad(DECK.x + 5, DECK.y + 5, DECK.width - 10, DECK.height - 10, PLATE_Z), 2.2);

    this.mouse = { x: 0, y: 0, world: { ...MOUSE_HOME }, ready: false };
    this.bubbles = [];
    this.history = new Map();
    this._seq = 0;

    // 两只前爪：左爪管左半边键，右爪管右半边键
    this.hands = [
      { side: "left", x: 0, y: 0, alpha: 0, press: 0, ready: false },
      { side: "right", x: 0, y: 0, alpha: 0, press: 0, ready: false }
    ];
  }

  /** 键帽气泡：和原版一样，飘在键盘上方，最多同时 6 个 */
  pushKeyBubble(code, at) {
    const key = this.keyMap.get(code);
    const label = LABELS[code] ?? key?.label ?? code.replace(/^(Key|Digit)/, "");
    const width = Math.max(18, 12 + label.length * 7);
    const spot = at ?? (key ? project(key.x + key.width / 2, key.y, PLATE_Z) : { x: KB_CX, y: PET_FOOT_Y });

    while (this.bubbles.filter((b) => b.kind === "key").length >= 6) {
      const index = this.bubbles.findIndex((b) => b.kind === "key");
      if (index === -1) break;
      this.bubbles.splice(index, 1);
    }

    this.bubbles.push({
      id: ++this._seq,
      kind: "key",
      label,
      width,
      x: spot.x,
      y: spot.y - 6,
      targetX: clamp(spot.x, DECK.x + 6, DECK.x + DECK.width - 6),
      at: performance.now(),
      life: 1020,
    });
  }

  /** 真实鼠标位置映射到桌面，带一点缓动，避免瞬移 */
  moveMouse(nx, ny) {
    this.mouse.world = {
      x: MOUSE_BOUNDS.left + (MOUSE_BOUNDS.right - MOUSE_BOUNDS.left) * clamp(nx, 0, 1),
      y: MOUSE_BOUNDS.top + (MOUSE_BOUNDS.bottom - MOUSE_BOUNDS.top) * clamp(ny, 0, 1),
    };
  }

  mouseScreen() {
    return project(this.mouse.world.x, this.mouse.world.y, PLATE_Z);
  }

  /** 屏幕坐标落在哪个键帽上（点键盘等于敲这个键） */
  keyAt(screenX, screenY) {
    const world = unproject(screenX, screenY + KEY_Z * 0.94);
    const slack = 1.4;
    for (const key of this.keys) {
      if (
        world.x >= key.x - slack && world.x <= key.x + key.width + slack &&
        world.y >= key.y - slack && world.y <= key.y + key.height + slack
      ) {
        return key.code;
      }
    }
    return null;
  }

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {{pressed:Set<string>, flashes:Map<string,number>, buttons:Set<string>, wheelKick:number}} input
   */
  draw(ctx, input, now) {
    this.drawKeyboard(ctx, input, now);
    if (this.paw) this.drawHands(ctx, input, now);
    this.drawMouse(ctx, input, now);
    this.drawBubbles(ctx, now);
  }

  setPaw(image) {
    this.paw = image;
  }

  /**
   * 前爪跟随：按下的键落在左半边就用左爪、右半边用右爪，
   * 爪子滑到键帽上方按一下，静止 0.4 秒后淡出（不挡画面）。
   */
  drawHands(ctx, input, now) {
    const targets = { left: null, right: null };
    for (const [code, at] of input.flashes) {
      if (now - at > 260) continue;
      const key = this.keyMap.get(code);
      if (!key) continue;
      const side = key.x + key.width / 2 < KB_CX ? "left" : "right";
      const current = targets[side];
      if (!current || at > current.at) targets[side] = { key, at };
    }

    const rest = {
      left: project(DECK.x + 62, DECK.y + 66, PLATE_Z),
      right: project(DECK.x + DECK.width - 62, DECK.y + 66, PLATE_Z),
    };

    for (const hand of this.hands) {
      const target = targets[hand.side];
      const hitting = !!target;
      const spot = target
        ? project(target.key.x + target.key.width / 2, target.key.y + target.key.height / 2, PLATE_Z)
        : rest[hand.side];

      const goalX = spot.x;
      const goalY = spot.y - (hitting ? 12 : 4);
      if (!hand.ready) {
        hand.x = goalX;
        hand.y = goalY;
        hand.ready = true;
      }
      hand.x += (goalX - hand.x) * 0.35;
      hand.y += (goalY - hand.y) * 0.35;

      const wantAlpha = hitting ? 1 : 0;
      hand.alpha += (wantAlpha - hand.alpha) * (hitting ? 0.5 : 0.12);
      hand.press += ((hitting ? 1 : 0) - hand.press) * 0.4;

      if (hand.alpha < 0.02) continue;

      // 爪子越靠右，倾斜角度越大，看起来像从身体两侧伸出来
      const tilt = (hand.side === "left" ? -1 : 1) * (0.12 + (hand.x - KB_CX) / 900);
      const scale = 0.9 + hand.press * 0.06;

      ctx.save();
      ctx.globalAlpha = Math.min(1, hand.alpha);
      ctx.translate(hand.x, hand.y + hand.press * 2.5);
      ctx.rotate(tilt);
      ctx.scale(scale, scale - hand.press * 0.05);
      const size = 46;
      ctx.drawImage(this.paw, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  drawKeyboard(ctx, input, now) {
    // 键盘下方的柔和椭圆阴影
    ctx.save();
    ctx.translate(KB_CX, HORIZON + 46);
    ctx.scale(DECK.width * 0.515, 11);
    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    halo.addColorStop(0, "rgba(20, 32, 58, 0.20)");
    halo.addColorStop(1, "rgba(20, 32, 58, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = "#151d2b";
    ctx.fill(this.floorEdge);
    ctx.fillStyle = "#243349";
    ctx.fill(this.floorTop);
    ctx.fillStyle = "#cfd9e6";
    ctx.fill(this.plate);

    for (const { key, up, down } of this.caps) {
      const flashAt = input.flashes.get(key.code);
      const active = input.pressed.has(key.code) || (flashAt !== undefined && now - flashAt < 135);
      const geometry = active ? down : up;
      const special = SPECIAL.has(key.code);

      ctx.fillStyle = active ? ACCENT : special ? "#5a6a86" : "#d5deec";
      ctx.fill(geometry.skirt);
      ctx.fillStyle = active ? "#e2661a" : special ? "#41506b" : "#b7c5dc";
      ctx.fill(geometry.front);
      ctx.fillStyle = active ? "#ffd9b0" : special ? "#8fa2c0" : "#fbfdff";
      ctx.fill(geometry.top);

      if (active) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = "#fff1dd";
        ctx.lineWidth = 0.8;
        ctx.stroke(geometry.top);
        ctx.restore();
      }

      if (key.label) {
        ctx.save();
        ctx.transform(geometry.xx, geometry.xy, geometry.yx, geometry.yy, geometry.center.x, geometry.center.y);
        ctx.fillStyle = special && !active ? "#ffffff" : "#3d4d6b";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `${key.height < 6 ? 4.4 : 6.2}px -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif`;
        ctx.fillText(key.label, 0, 0);
        ctx.restore();
      }
    }
  }

  drawMouse(ctx, input, now) {
    const target = this.mouseScreen();
    if (!this.mouse.ready) {
      this.mouse.x = target.x;
      this.mouse.y = target.y;
      this.mouse.ready = true;
    }
    this.mouse.x += (target.x - this.mouse.x) * 0.22;
    this.mouse.y += (target.y - this.mouse.y) * 0.22;

    const sx = this.mouse.x;
    const sy = this.mouse.y;

    // 落地阴影
    ctx.save();
    ctx.translate(sx - 2, sy + 19);
    ctx.scale(22, 6);
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shadow.addColorStop(0, "rgba(20, 32, 58, 0.24)");
    shadow.addColorStop(1, "rgba(20, 32, 58, 0)");
    ctx.fillStyle = shadow;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const origin = unproject(sx, sy + 5);
    const at = (dx, dy, dz = 0) => project(origin.x + dx, origin.y + dy, dz);
    const curve = (path, a, b, c, d) => path.bezierCurveTo(a.x, a.y, b.x, b.y, c.x, c.y);

    const body = new Path2D();
    const top = at(0, -24, 6);
    const bottom = at(0, 25, 4);
    body.moveTo(top.x, top.y);
    curve(body, at(13, -24, 7), at(20, -16, 9), at(21, -2, 10));
    curve(body, at(21, 5, 8.5), at(20, 12, 6.5), at(17, 17, 5));
    curve(body, at(14, 24, 4), at(7, 25, 4), bottom);
    curve(body, at(-7, 25, 4), at(-14, 24, 4), at(-17, 17, 5));
    curve(body, at(-20, 12, 6.5), at(-21, 5, 8.5), at(-21, -2, 10));
    curve(body, at(-20, -16, 9), at(-13, -24, 7), top);
    body.closePath();

    // 底面（壳体）
    ctx.save();
    ctx.translate(0, 2.8);
    ctx.fillStyle = "#9aa9c4";
    ctx.fill(body);
    ctx.strokeStyle = "#4c5b78";
    ctx.lineWidth = 1.1;
    ctx.stroke(body);
    ctx.restore();

    // 顶面渐变
    const spec = at(-6, -8, 11.5);
    const sheen = ctx.createRadialGradient(spec.x, spec.y, 1, spec.x, spec.y, Math.max(10, bottom.y - top.y));
    sheen.addColorStop(0, "#ffffff");
    sheen.addColorStop(0.55, "#eef3fb");
    sheen.addColorStop(1, "#cfd9ea");
    ctx.fillStyle = sheen;
    ctx.fill(body);

    const lit = (code) => input.buttons.has(code) || (input.flashes.get(code) !== undefined && now - input.flashes.get(code) < 140);

    ctx.save();
    ctx.clip(body);
    const wheelTop = at(0, 1, 10.2);
    for (const [code, side] of [["MouseRight", -1], ["MouseLeft", 1]]) {
      const seam = new Path2D();
      seam.moveTo(wheelTop.x, wheelTop.y);
      curve(seam, at(side * 6, 1, 10), at(side * 13, 3, 9), at(side * 22, 2, 8));
      const fill = new Path2D(seam);
      fill.lineTo(at(side * 26, 30, 4).x, at(side * 26, 30, 4).y);
      fill.lineTo(at(0, 30, 4).x, at(0, 30, 4).y);
      fill.lineTo(bottom.x, bottom.y);
      fill.closePath();
      ctx.fillStyle = lit(code) ? "#ffb27a" : "rgba(255,255,255,0.28)";
      ctx.fill(fill);
      ctx.strokeStyle = "#bdc9de";
      ctx.lineWidth = 0.85;
      ctx.stroke(seam);
    }

    // 中缝 + 滚轮
    const seam = new Path2D();
    seam.moveTo(wheelTop.x, wheelTop.y);
    curve(seam, at(0, 9, 8.8), at(0, 19, 5.5), bottom);
    ctx.strokeStyle = "#9aa9c4";
    ctx.lineWidth = 1;
    ctx.stroke(seam);

    const wheelA = at(0, 5.5, 9.4);
    const wheelB = at(0, 18.5, 6.2);
    const cx = (wheelA.x + wheelB.x) / 2;
    const cy = (wheelA.y + wheelB.y) / 2;
    const length = Math.max(8.5, Math.hypot(wheelB.x - wheelA.x, wheelB.y - wheelA.y));
    const angle = Math.atan2(wheelB.y - wheelA.y, wheelB.x - wheelA.x) - Math.PI / 2;
    const wheelLit = input.flashes.has("WheelUp") || input.flashes.has("WheelDown") || input.buttons.has("MouseMiddle");

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.roundRect(-2.4, -length / 2, 4.8, length, 2.4);
    ctx.fillStyle = wheelLit ? "#ffb27a" : "#4b73d6";
    ctx.fill();
    ctx.restore();
    ctx.restore();

    ctx.strokeStyle = "#647696";
    ctx.lineWidth = 1.05;
    ctx.stroke(body);
  }

  drawBubbles(ctx, now) {
    this.bubbles = this.bubbles.filter((bubble) => now - bubble.at < bubble.life);
    for (const bubble of this.bubbles) {
      const life = (now - bubble.at) / bubble.life;
      const rise = Math.min(28, (now - bubble.at) * 0.05);
      const alpha = life < 0.15 ? life / 0.15 : life > 0.75 ? (1 - life) / 0.25 : 1;
      const y = bubble.y - rise;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.translate(bubble.x, y);
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.strokeStyle = "rgba(120, 140, 170, 0.55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-bubble.width / 2, -9, bubble.width, 18, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#3a4a66";
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(bubble.label, 0, 0.5);
      ctx.restore();
    }
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}