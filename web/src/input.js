/**
 * 键鼠输入状态
 * ------------------------------------------------------------------
 * 宿主用全局钩子把真实的键盘/鼠标事件推过来（type: "input"），
 * 预览模式下也监听页面自身的键盘/鼠标，效果一致。
 *
 * 维护三份状态供渲染层读取：
 *   pressed  当前按住的键（Set<code>）
 *   flashes  最近触发过的键 → 触发时间（用来做 135ms 的按下去回弹）
 *   buttons  当前按住的鼠标键（MouseLeft / MouseRight / MouseMiddle）
 */
export class InputState {
  constructor() {
    this.pressed = new Set();
    this.flashes = new Map();
    this.buttons = new Set();
    this.enabled = true;

    this.nx = 0.5;
    this.ny = 0.5;
    this.mouseAt = 0;

    /** 打字强度 0~1，用于敲击抖动幅度 */
    this.typing = 0;
    this.lastKeyAt = 0;

    this.onKeyStrike = null;
    this.onMouseStrike = null;
    this.onWheel = null;
  }

  keyDown(code) {
    if (!code) return;
    const now = performance.now();
    if (this.pressed.has(code)) return;
    this.pressed.add(code);
    this.flashes.set(code, now);
    this.lastKeyAt = now;
    this.typing = Math.min(1, this.typing + 0.42);
    this.onKeyStrike?.(code, now);
  }

  keyUp(code) {
    if (!code) return;
    this.pressed.delete(code);
  }

  mouseMove(nx, ny) {
    if (typeof nx !== "number" || typeof ny !== "number") return;
    this.nx = nx;
    this.ny = ny;
    this.mouseAt = performance.now();
  }

  mouseDown(button) {
    if (!button) return;
    this.buttons.add(button);
    this.flashes.set(button, performance.now());
    this.onMouseStrike?.(button, performance.now());
  }

  mouseUp(button) {
    if (!button) return;
    this.buttons.delete(button);
  }

  wheel(direction) {
    if (!direction) return;
    const now = performance.now();
    this.flashes.set(direction, now);
    this.onWheel?.(direction, now);
  }

  /** 每帧调用：衰减打字强度、清理过期闪烁 */
  tick(now) {
    this.typing *= 0.9;
    if (this.typing < 0.01) this.typing = 0;

    for (const [code, at] of this.flashes) {
      if (now - at > 600) this.flashes.delete(code);
    }
    if (now - this.lastKeyAt > 320) this.pressed.clear();
  }

  /** 鼠标最近是否活跃（用来让角色朝鼠标偏头） */
  get mouseActive() {
    return performance.now() - this.mouseAt < 1800;
  }

  applyEvent(message) {
    if (!this.enabled) return;
    switch (message.evt) {
      case "keydown": this.keyDown(message.code); break;
      case "keyup": this.keyUp(message.code); break;
      case "mousemove": this.mouseMove(message.nx, message.ny); break;
      case "mousedown": this.mouseDown(message.code); break;
      case "mouseup": this.mouseUp(message.code); break;
      case "wheel": this.wheel(message.code); break;
    }
  }
}

/** 预览模式（浏览器直接打开）时用页面内事件模拟真实键鼠 */
export function attachLocalInput(input) {
  const codeOf = (event) => event.code || event.key;

  window.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLElement && event.target.closest("input,select,textarea")) return;
    if (event.repeat) return;
    input.keyDown(codeOf(event));
  });
  window.addEventListener("keyup", (event) => input.keyUp(codeOf(event)));

  window.addEventListener("pointermove", (event) => {
    input.mouseMove(event.screenX / Math.max(1, window.screen.width), event.screenY / Math.max(1, window.screen.height));
  });
  window.addEventListener("pointerdown", (event) => {
    input.mouseDown(["MouseLeft", "MouseMiddle", "MouseRight"][event.button] ?? null);
  });
  window.addEventListener("pointerup", (event) => {
    input.mouseUp(["MouseLeft", "MouseMiddle", "MouseRight"][event.button] ?? null);
  });
  window.addEventListener("wheel", (event) => input.wheel(event.deltaY < 0 ? "WheelUp" : "WheelDown"), { passive: true });
  window.addEventListener("blur", () => {
    input.pressed.clear();
    input.buttons.clear();
  });
}