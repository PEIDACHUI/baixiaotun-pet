/**
 * 与 WPF 宿主（WebView2）通信的薄封装。
 * 在普通浏览器里打开时自动降级为「预览模式」，不发送任何宿主指令。
 */
// Windows 宿主用 WebView2 的 window.chrome.webview；
// 若将来有其它宿主注入同接口的 window.petHost，也一并兼容（优先级低于 WebView2）。
const host =
  typeof window !== "undefined" ? window.chrome?.webview || window.petHost : undefined;

export const isHost = !!host;

export function post(message) {
  if (host) {
    host.postMessage(message);
  } else {
    // 预览模式：把消息打到控制台，方便调样式时观察
    console.debug("[pet→host]", message);
  }
}

export function onHostMessage(handler) {
  if (host) {
    host.addEventListener("message", (event) => handler(event.data));
  }
}

/**
 * 宿主能力探测：外壳的版本号、当前缩放等。
 * 前端不依赖宿主返回值即可独立跑起来。
 */
export const capabilities = {
  drag: isHost,
  menu: isHost,
  passthrough: isHost,
};