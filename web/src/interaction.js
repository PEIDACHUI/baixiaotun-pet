import { post, capabilities } from "./bridge.js";

/**
 * 鼠标交互：拖拽移动窗口 / 左键互动 / 右键菜单
 * 拖拽走宿主（WPF 移动窗口），因此前端只负责上报屏幕坐标。
 *
 * 额外：
 *   - 按在脑袋上不松手 220ms → 进入抚摸状态（宿主不需要参与，纯前端表现）
 *   - 抚摸中把鼠标拖出 16px → 退出抚摸，转为正常拖拽
 */
export function attachInteraction(canvas, renderer, handlers = {}) {
  let pressing = false;
  let dragging = false;
  let petting = false;
  let headPress = false;
  let petTimer = null;
  let startX = 0;
  let startY = 0;
  let lastScreen = { x: 0, y: 0 };
  let hovering = false;

  const clearPetTimer = () => {
    if (petTimer) {
      clearTimeout(petTimer);
      petTimer = null;
    }
  };

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    if (!renderer.hitTest(event.clientX, event.clientY)) return;

    pressing = true;
    dragging = false;
    petting = false;
    startX = event.clientX;
    startY = event.clientY;
    lastScreen = { x: event.screenX, y: event.screenY };
    canvas.setPointerCapture?.(event.pointerId);
    handlers.onPressStart?.();

    headPress = renderer.headHitTest?.(event.clientX, event.clientY) === true;
    if (headPress) {
      clearPetTimer();
      petTimer = setTimeout(() => {
        petTimer = null;
        if (!pressing || dragging) return;
        petting = true;
        handlers.onPetStart?.();
      }, 220);
    }
  };

  const onPointerMove = (event) => {
    if (!pressing) {
      const hit = renderer.hitTest(event.clientX, event.clientY);
      handlers.onHover?.(event, hit);
      // 鼠标从外面移到角色身上 = 一次悬停触发（每次只触发一句）
      if (hit && !hovering) {
        hovering = true;
        handlers.onHoverEnter?.(event);
      } else if (!hit) {
        hovering = false;
      }
      return;
    }

    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const dist = Math.hypot(dx, dy);

    // 抚摸中拖走了 → 退出抚摸，接着当拖拽处理
    if (petting) {
      if (dist <= 16) return;
      petting = false;
      clearPetTimer();
      handlers.onPetEnd?.();
      dragging = true;
      startX = event.clientX;
      startY = event.clientY;
      if (capabilities.drag) post({ type: "dragStart", x: event.screenX, y: event.screenY });
      handlers.onDragStart?.();
      return;
    }

    // 按在脑袋上时，阈值放宽一点，先留出「按住抚摸」的机会
    const threshold = headPress ? 14 : 4;
    if (!dragging && dist > threshold) {
      clearPetTimer();
      dragging = true;
      if (capabilities.drag) {
        post({ type: "dragStart", x: lastScreen.x, y: lastScreen.y });
      }
      handlers.onDragStart?.();
    }

    if (dragging && capabilities.drag) {
      post({ type: "dragMove", x: event.screenX, y: event.screenY });
    }
  };

  const onPointerUp = (event) => {
    if (!pressing) return;
    pressing = false;
    clearPetTimer();
    canvas.releasePointerCapture?.(event.pointerId);

    if (petting) {
      petting = false;
      handlers.onPetEnd?.();
      return;
    }

    if (dragging) {
      dragging = false;
      if (capabilities.drag) post({ type: "dragEnd" });
      handlers.onDragEnd?.();
    } else {
      handlers.onClick?.(event);
    }
  };

  const onContextMenu = (event) => {
    event.preventDefault();
    if (!renderer.hitTest(event.clientX, event.clientY)) return;
    if (capabilities.menu) post({ type: "menu" });
    handlers.onContextMenu?.();
  };

  // 某些宿主里 Chromium 不会派发 contextmenu，这里用 mousedown(button=2) 兜底
  const onMouseDown = (event) => {
    if (event.button !== 2) return;
    event.preventDefault();
    if (!renderer.hitTest(event.clientX, event.clientY)) return;
    if (capabilities.menu) post({ type: "menu" });
    handlers.onContextMenu?.();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointerleave", () => {
    hovering = false;
    handlers.onHoverLeave?.();
  });
  canvas.addEventListener("pointercancel", () => {
    if (dragging && capabilities.drag) post({ type: "dragEnd" });
    pressing = false;
    dragging = false;
  });
  canvas.addEventListener("contextmenu", onContextMenu);
  canvas.addEventListener("mousedown", onMouseDown);

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("contextmenu", onContextMenu);
  };
}