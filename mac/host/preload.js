/**
 * preload：把宿主消息接口注入页面，让 ../web 里的前端代码一行都不用改就能在 macOS 上跑。
 *   web → 宿主：window.petHost.postMessage(msg)
 *   宿主 → web：window.petHost.addEventListener("message", e => e.data)
 * （Windows 版走的是 WebView2 的 window.chrome.webview，接口形状保持一致）
 */
const { contextBridge, ipcRenderer } = require("electron");

const listeners = new Set();

ipcRenderer.on("host-message", (_event, data) => {
  for (const cb of listeners) {
    try {
      cb({ data });
    } catch (err) {
      console.error("[host→web] handler error", err);
    }
  }
});

contextBridge.exposeInMainWorld("petHost", {
  postMessage: (message) => {
    try {
      ipcRenderer.send("web-message", JSON.parse(JSON.stringify(message)));
    } catch (err) {
      console.error("[web→host] postMessage failed", err);
    }
  },
  addEventListener: (type, cb) => {
    if (type === "message" && typeof cb === "function") listeners.add(cb);
  },
  removeEventListener: (type, cb) => {
    if (type === "message") listeners.delete(cb);
  },
});