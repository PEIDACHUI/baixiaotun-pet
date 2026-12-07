/**
 * 皮肤加载器
 * ------------------------------------------------------------------
 * 目录约定的最小结构：
 *   skins/<skinId>/manifest.json
 *   skins/<skinId>/<任意图片、音频>
 *
 * manifest.json 支持两种模式：
 *
 * 1) frames 模式（整套立绘，最简单）
 *    "outfits": [{
 *      "id": "qing", "name": "青衫",
 *      "frames": { "idle": "qing/idle.png", "blink": "...", "happy": "...", "shy": "..." }
 *    }]
 *
 * 2) layers 模式（身体 + 头部合成，适合分离素材）
 *    "outfits": [{
 *      "id": "nani", "name": "纳尼", "body": "nani/body.png",
 *      "headAnchor": { "x": 190, "y": 118 },
 *      "heads": { "idle": "nani/head_idle.png", "blink": "...", "happy": "...", "shy": "..." }
 *    }]
 */

const EXPRESSIONS = ["idle", "blink", "happy", "shy"];

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // 单张缺失不阻塞整体皮肤
    img.src = url;
  });
}

async function mapValues(obj, baseUrl) {
  const out = {};
  if (!obj) return out;
  await Promise.all(
    Object.entries(obj).map(async ([key, value]) => {
      if (typeof value !== "string") return;
      out[key] = await loadImage(new URL(value, baseUrl).href);
    })
  );
  // 清理加载失败的项，避免渲染时空引用
  for (const key of Object.keys(out)) if (!out[key]) delete out[key];
  return out;
}

export class Skin {
  constructor(manifest, baseUrl) {
    this.id = manifest.id;
    this.name = manifest.name || manifest.id;
    this.manifest = manifest;
    this.baseUrl = baseUrl;
    this.canvas = {
      width: manifest.canvas?.width ?? 380,
      height: manifest.canvas?.height ?? 460,
    };
    this.outfits = [];
    this.stickers = [];
    this.lines = manifest.lines || {};
    this.voice = manifest.voice || {};
    this.defaultOutfit = manifest.defaultOutfit || manifest.outfits?.[0]?.id || "";
  }

  getOutfit(id) {
    return this.outfits.find((o) => o.id === id) || this.outfits[0];
  }

  static async load(skinId) {
    const manifestUrl = new URL(`/skins/${skinId}/manifest.json`, location.origin);
    const res = await fetch(manifestUrl.href, { cache: "no-cache" });
    if (!res.ok) throw new Error(`皮肤清单加载失败：${skinId}`);
    const manifest = await res.json();

    const skin = new Skin(manifest, new URL("./", manifestUrl));
    for (const raw of manifest.outfits || []) {
      const outfit = {
        id: raw.id,
        name: raw.name || raw.id,
        frames: await mapValues(raw.frames, skin.baseUrl),
        heads: await mapValues(raw.heads, skin.baseUrl),
        headAnchor: raw.headAnchor || null,
      };
      if (raw.body) {
        const body = await loadImage(new URL(raw.body, skin.baseUrl).href);
        outfit.frames.idle = outfit.frames.idle || body;
        outfit.bodyImage = body;
      }
      skin.outfits.push(outfit);
    }

    // 表情包：每张都是独立贴纸，按 id 取用
    for (const raw of manifest.stickers || []) {
      if (!raw || typeof raw.file !== "string") continue;
      const image = await loadImage(new URL(raw.file, skin.baseUrl).href);
      if (!image) continue;
      skin.stickers.push({ id: raw.id || raw.file, label: raw.label || raw.id || "", image });
    }

    return skin;
  }
}

export { EXPRESSIONS };