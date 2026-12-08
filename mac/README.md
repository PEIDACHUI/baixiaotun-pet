# 白小豚桌宠 1.0 版 · macOS

Windows 版（.NET 8 WPF + WebView2）的 macOS 移植。**前端与 Windows 版共用同一份**（根目录 `web/`、`skins/`），一行没改；只把宿主外壳换成 Electron：

| Windows (WPF) | macOS (Electron) |
|---|---|
| 透明无边框 `Window` | `BrowserWindow {transparent, frame:false}` |
| 托盘 `NotifyIcon` | `Tray` + `LSUIElement`（不占 Dock） |
| WebView2 `window.chrome.webview` | preload 注入 `window.petHost`（同名同接口，`web/src/bridge.js` 两边都认） |
| `SetWindowLong` 点击穿透 | `setIgnoreMouseEvents(forward:true)` |
| 全局键鼠 Hook | `uiohook-napi`（Node-API 预编译，需「辅助功能」授权） |
| 读本地文件 | 本地 `127.0.0.1` 随机端口静态服务（避开 `file://` 下 fetch / canvas 的限制） |

## 目录

```
mac/
  host/
    main.js        窗口 / 菜单栏 / 设置 / 静态服务 / 光标轮询 / QA 截图
    preload.js     注入 window.petHost，把 IPC 包成 WebView2 的接口形状
    inputhook.js   uiohook-napi → {evt, code, nx, ny}
    assets/        菜单栏模板图标（16 / 32）
    package.json   只有 uiohook-napi 一个依赖
  build.sh         拼 .app → ad-hoc 签名 → DMG
  使用说明-macOS.txt
```

`web/`、`skins/`、`icon.icns` 都在仓库根，build 时复制进 `.app`。

## 构建

```bash
./mac/build.sh              # 出 dist/白小豚桌宠1.0版-macOS.dmg
./mac/build.sh --no-dmg     # 只拼 .app（在 mac/build/白小豚桌宠.app）
./mac/build.sh --install    # 拼完直接装进 /Applications 并启动
```

- 运行时优先用 `~/Library/Caches/electron/*/electron-v*-darwin-arm64.zip`，没有就用 npm 拉 Electron 37.10.3。
- 依赖缺了会自动 `npm install --omit=dev`（走 npmmirror）。
- 只做 ad-hoc 签名（`codesign -s -`），没有 Apple 公证：换机器首次打开需要「右键 → 打开」。

## 与前端约定的消息

宿主 → 前端：`init / input / cursor / fishing / inputLink / voiceLoop / visible / outfit / sticker / scale / passthrough / reload / mute`

前端 → 宿主：`ready / dragStart / dragMove / dragEnd / menu / outfit / quit`

`sticker` 由菜单栏「表情包」子菜单发出，`id` 为空表示随机。

## 设置 / 皮肤 / 日志

```
~/Library/Application Support/白小豚桌宠/settings.json
~/Library/Application Support/白小豚桌宠/skins/
~/Library/Application Support/白小豚桌宠/log.txt
```

## 自检（不需要录屏权限）

打包后直接跑二进制，用环境变量抓窗口内容：

```bash
PET_SHOT=/tmp/a.png ./mac/build/白小豚桌宠.app/Contents/MacOS/Electron
PET_SHOT=/tmp/b.png PET_SHOT_STICKER=mvp ./mac/build/白小豚桌宠.app/Contents/MacOS/Electron
```

`main.js` 里这段由环境变量开关，正常启动不受影响。

## 已知限制

- ad-hoc 签名，未做 Apple 公证。
- 全局键鼠联动依赖「辅助功能」授权；未授权时自动降级，其他功能正常。
- 运行时按 arm64 取；Intel Mac 会去找 `darwin-x64` 的包。