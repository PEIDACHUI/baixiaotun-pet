/**
 * 循环语音
 * ------------------------------------------------------------------
 * manifest 里的写法：
 *   "voiceLoop": {
 *     "enabled": true,
 *     "gap": 1100,                                  // 两段之间停顿（毫秒）
 *     "items": [
 *       { "file": "voice/01.mp3", "text": "能别放屁吗" }
 *     ]
 *   }
 *
 * 行为（mode = "hover"，当前默认）：鼠标移到角色身上一次，播一句，按 01 → 02 → 03 → 01
 * 的顺序往下走；一次只播一个，播完就安静等着下一次移上去。
 * 行为（mode = "loop"）：按顺序播一段 → 播完停 gap 毫秒 → 下一段 → 一直循环。
 * 每段开始播放时把头一句文字交给气泡显示，时长跟着音频走。
 */
export class VoiceLoop {
  /**
   * @param {string} baseUrl 皮肤目录（用来拼音频相对路径）
   * @param {object} config manifest.voiceLoop
   * @param {{onSay?: (text: string, duration: number) => void}} hooks
   */
  constructor(baseUrl, config, { onSay } = {}) {
    const raw = Array.isArray(config?.items) ? config.items : [];
    this.items = raw
      .filter((it) => it && typeof it.file === "string" && it.file)
      .map((it) => ({
        url: new URL(it.file, baseUrl).href,
        text: typeof it.text === "string" ? it.text : "",
        duration: Number(it.duration) > 0 ? Number(it.duration) * 1000 : 0,
      }));

    this.gap = Number(config?.gap) > 0 ? Number(config.gap) : 1100;
    this.roundGap = Number(config?.roundGap) > 0 ? Number(config.roundGap) : this.gap;
    this.mode = config?.mode === "loop" ? "loop" : "hover";
    this.enabled = config?.enabled !== false && this.items.length > 0;
    this.onSay = typeof onSay === "function" ? onSay : () => {};

    this.audio = new Audio();
    this.audio.preload = "auto";
    this.audio.volume = 0.9;

    this.index = 0;
    this.current = null;
    this.running = false;
    this.muted = false;
    this.suspended = false;
    this.resting = false;
    this.blocked = false;
    this.timer = null;

    this.audio.addEventListener("playing", () => {
      this.blocked = false;
      const item = this.current;
      if (!item) return;
      const ms = Number.isFinite(this.audio.duration) && this.audio.duration > 0
        ? this.audio.duration * 1000
        : item.duration || 2400;
      this.onSay(item.text, ms + 420);
    });
    this.audio.addEventListener("ended", () => this.queueNext());
    this.audio.addEventListener("error", () => this.queueNext(this.gap + 600));
  }

  get hasContent() {
    return this.items.length > 0;
  }

  /** 启动（只有 loop 模式会真的自动开播；hover 模式保持安静等鼠标过来） */
  start(delay = 2200) {
    this.stop();
    if (!this.enabled) return;
    if (this.mode !== "loop") return;
    this.running = true;
    this.timer = window.setTimeout(() => this.playNext(), delay);
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.timer = null;
    try {
      this.audio.pause();
    } catch {
      /* 忽略 */
    }
  }

  setMuted(on) {
    this.muted = !!on;
    if (this.muted) {
      clearTimeout(this.timer);
      this.timer = null;
      try {
        this.audio.pause();
      } catch {
        /* 忽略 */
      }
    } else if (this.running && !this.suspended) {
      this.queueNext(400);
    }
  }

  /** 桌宠被隐藏时挂起，显示时接着循环 */
  setSuspended(on) {
    this.suspended = !!on;
    if (this.suspended) {
      clearTimeout(this.timer);
      this.timer = null;
      try {
        this.audio.pause();
      } catch {
        /* 忽略 */
      }
    } else if (this.running && !this.muted && !this.resting) {
      this.queueNext(600);
    }
  }

  /** 摸鱼时让循环语音歇着（单独插播仍然可用） */
  setResting(on) {
    this.resting = !!on;
    if (this.resting) {
      clearTimeout(this.timer);
      this.timer = null;
    } else if (this.running && !this.muted && !this.suspended) {
      this.queueNext(800);
    }
  }

  /** 浏览器拦了自动播放（没拿到用户手势）时，等一次点击/按键再继续 */
  retry() {
    if (!this.running || this.muted || this.suspended) return;
    if (!this.blocked) return;
    this.blocked = false;
    this.index = (this.index - 1 + this.items.length) % this.items.length;
    this.playNext();
  }

  /** 单独播其中一段（不改变循环进度），播完继续原循环 */
  playOnce(index = 0) {
    if (!this.items.length || this.muted || this.suspended) return;
    const item = this.items[index] || this.items[0];
    clearTimeout(this.timer);
    this.timer = null;
    this.current = item;
    this.onSay(item.text, item.duration || 3000);
    try {
      this.audio.src = item.url;
      const played = this.audio.play();
      if (played && typeof played.catch === "function") {
        played.catch(() => {
          this.blocked = true;
        });
      }
    } catch {
      /* 忽略 */
    }
  }

  get isPlaying() {
    return !!this.audio.src && !this.audio.paused && !this.audio.ended;
  }

  /** 悬停触发：播下一句（一次只播一个，不排下一次） */
  playNextOnce() {
    if (!this.enabled || !this.items.length) return false;
    if (this.muted || this.suspended || this.resting) return false;
    if (this.isPlaying) return false;

    clearTimeout(this.timer);
    this.timer = null;

    const item = this.items[this.index % this.items.length];
    const len = this.items.length;
    this.index = (this.index + 1) % len;
    this.current = item;
    this.onSay(item.text, item.duration || 3000);

    try {
      this.audio.src = item.url;
      const played = this.audio.play();
      if (played && typeof played.catch === "function") {
        played.catch(() => {
          this.index = (this.index - 1 + len) % len;
        });
      }
    } catch {
      /* 忽略 */
    }
    return true;
  }

  playNext() {
    if (!this.running || this.muted || this.suspended || this.resting || !this.items.length) return;
    clearTimeout(this.timer);
    this.timer = null;

    const item = this.items[this.index % this.items.length];
    this.index = (this.index + 1) % this.items.length;
    this.current = item;

    // 先按已知时长把字显示出来，音频真正开始后会用真实时长刷新
    this.onSay(item.text, item.duration || 3000);

    try {
      this.audio.src = item.url;
      const played = this.audio.play();
      if (played && typeof played.catch === "function") {
        played.catch(() => {
          // 自动播放被拦：退回这一段，拿到用户手势后重放
          this.index = (this.index - 1 + this.items.length) % this.items.length;
          this.blocked = true;
          this.queueNext(1600);
        });
      }
    } catch {
      this.queueNext(this.gap + 600);
    }
  }

  queueNext(gap) {
    if (!this.running || this.muted || this.suspended || this.resting) return;
    clearTimeout(this.timer);
    // 一轮播完（回到第 0 段之前）用 roundGap，其余用小间隔
    const wait = gap ?? (this.index % this.items.length === 0 ? this.roundGap : this.gap);
    this.timer = window.setTimeout(() => this.playNext(), wait);
  }
}