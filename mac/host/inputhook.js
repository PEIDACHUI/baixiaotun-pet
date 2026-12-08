/**
 * macOS 全局键鼠钩子（可选能力）
 * ---------------------------------------------------------------
 * 用 uiohook-napi 的预编译 Node-API 二进制，把真实按键 / 鼠标事件
 * 转换成前端那套协议：{ evt, code, nx, ny }
 *   evt: keydown / keyup / mousemove / mousedown / mouseup / wheel
 *   code: DOM 的 KeyboardEvent.code（KeyA / Digit1 / Enter …）或 MouseLeft / MouseRight / WheelUp …
 *
 * 说明：macOS 需要在「系统设置 → 隐私与安全 → 辅助功能」里勾选本 App，
 * 没授权时钩子启动会失败，这里吞掉异常并回调 onError，不影响桌宠本体。
 */

let mod = null;
try {
  mod = require("uiohook-napi");
} catch (err) {
  mod = null;
}

// uiohook 的键码（跨平台统一为 VC_* 值）→ DOM code
const SPECIAL = {
  Backspace: "Backspace",
  Tab: "Tab",
  Enter: "Enter",
  NumpadEnter: "Enter",
  CapsLock: "CapsLock",
  Escape: "Escape",
  Space: "Space",
  PageUp: "PageUp",
  PageDown: "PageDown",
  End: "End",
  Home: "Home",
  Insert: "Insert",
  Delete: "Delete",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  Semicolon: "Semicolon",
  Equal: "Equal",
  Comma: "Comma",
  Minus: "Minus",
  Period: "Period",
  Slash: "Slash",
  Backquote: "Backquote",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Backslash: "Backslash",
  Quote: "Quote",
  Ctrl: "ControlLeft",
  CtrlRight: "ControlRight",
  Alt: "AltLeft",
  AltRight: "AltRight",
  Shift: "ShiftLeft",
  ShiftRight: "ShiftRight",
  Meta: "MetaLeft",
  MetaRight: "MetaRight",
  NumLock: "NumLock",
  ScrollLock: "ScrollLock",
  PrintScreen: "PrintScreen",
  NumpadMultiply: "NumpadMultiply",
  NumpadAdd: "NumpadAdd",
  NumpadSubtract: "NumpadSubtract",
  NumpadDecimal: "NumpadDecimal",
  NumpadDivide: "NumpadDivide",
  Numpad0: "Numpad0",
  Numpad1: "Numpad1",
  Numpad2: "Numpad2",
  Numpad3: "Numpad3",
  Numpad4: "Numpad4",
  Numpad5: "Numpad5",
  Numpad6: "Numpad6",
  Numpad7: "Numpad7",
  Numpad8: "Numpad8",
  Numpad9: "Numpad9",
};

function toDomCode(name) {
  if (/^[A-Z]$/.test(name)) return "Key" + name;
  if (/^[0-9]$/.test(name)) return "Digit" + name;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(name)) return name;
  return SPECIAL[name] || null;
}

const KEYCODES = new Map();

function buildKeycodeMap() {
  if (!mod || !mod.UiohookKey) return;
  // 数字码 → DOM code（同名多次出现时先到先得，Numpad 的怪值自然被忽略）
  const seen = new Set();
  for (const [name, vc] of Object.entries(mod.UiohookKey)) {
    if (typeof vc !== "number") continue;
    if (name.startsWith("Numpad") && !/^Numpad[0-9]$|^Numpad(Multiply|Add|Subtract|Decimal|Divide)$/.test(name)) continue;
    const code = toDomCode(name);
    if (!code) continue;
    if (seen.has(vc) || KEYCODES.has(vc)) continue;
    seen.add(vc);
    KEYCODES.set(vc, code);
  }
}

buildKeycodeMap();

const BUTTONS = { 1: "MouseLeft", 2: "MouseRight", 3: "MouseMiddle" };

class MacInputHook {
  constructor({ onEvent, onError } = {}) {
    this.onEvent = onEvent || (() => {});
    this.onError = onError || (() => {});
    this.available = !!mod;
    this.running = false;

    this._lastMove = 0;
    this._lastPx = null;

    this._handlers = {};
  }

  _dispatch(payload) {
    try {
      this.onEvent(payload);
    } catch (err) {
      this.onError("dispatch: " + err.message);
    }
  }

  _screen() {
    const { screen } = require("electron");
    const b = screen.getPrimaryDisplay().bounds;
    return { w: Math.max(1, b.width), h: Math.max(1, b.height) };
  }

  start() {
    if (!this.available || this.running) return false;
    const { uIOhook } = mod;

    this._handlers = {
      keydown: (e) => {
        const code = KEYCODES.get(e.keycode);
        if (code) this._dispatch({ type: "keydown", code });
      },
      keyup: (e) => {
        const code = KEYCODES.get(e.keycode);
        if (code) this._dispatch({ type: "keyup", code });
      },
      mousedown: (e) => {
        const code = BUTTONS[e.button] || null;
        if (code) this._dispatch({ type: "mousedown", code });
      },
      mouseup: (e) => {
        const code = BUTTONS[e.button] || null;
        if (code) this._dispatch({ type: "mouseup", code });
      },
      wheel: (e) => {
        // direction 3 = 垂直
        const code = e.rotation < 0 ? "WheelUp" : "WheelDown";
        this._dispatch({ type: "wheel", code });
      },
      mousemove: (e) => {
        const now = Date.now();
        if (now - this._lastMove < 15) return;
        this._lastMove = now;
        if (this._lastPx && Math.abs(e.x - this._lastPx.x) < 2 && Math.abs(e.y - this._lastPx.y) < 2) return;
        this._lastPx = { x: e.x, y: e.y };
        const s = this._screen();
        this._dispatch({ type: "mousemove", code: null, nx: e.x / s.w, ny: e.y / s.h });
      },
    };

    try {
      for (const [name, fn] of Object.entries(this._handlers)) uIOhook.on(name, fn);
      uIOhook.start();
      this.running = true;
      return true;
    } catch (err) {
      this.onError("start failed: " + err.message);
      this.stop();
      return false;
    }
  }

  stop() {
    if (!this.available || !this.running) return;
    const { uIOhook } = mod;
    try {
      uIOhook.stop();
      for (const [name, fn] of Object.entries(this._handlers)) {
        if (typeof uIOhook.off === "function") uIOhook.off(name, fn);
        else if (typeof uIOhook.removeListener === "function") uIOhook.removeListener(name, fn);
      }
    } catch (err) {
      this.onError("stop failed: " + err.message);
    }
    this.running = false;
  }
}

module.exports = { MacInputHook };