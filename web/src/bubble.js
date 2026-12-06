/** 头顶对话气泡 */
export class Bubble {
  constructor(el) {
    this.el = el;
    this.timer = null;
    this.hideTimer = null;
  }

  show(text, duration = 2600) {
    if (!text) return;
    this.el.textContent = text;
    this.el.hidden = false;
    // 强制回流，保证过渡动画每次都触发
    void this.el.offsetWidth;
    this.el.classList.add("show");

    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.el.classList.remove("show");
      this.timer = window.setTimeout(() => {
        this.el.hidden = true;
      }, 220);
    }, duration);
  }

  hide() {
    this.el.classList.remove("show");
    this.el.hidden = true;
    clearTimeout(this.hideTimer);
    clearTimeout(this.timer);
  }
}