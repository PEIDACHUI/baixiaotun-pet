# 白小豚桌宠 · 1.0 版（Rebuild）

按原版「纯稚桌宠」的**架构与交互**重写的一套桌宠，代码全部新写，不含原版的激活码、云端插件签名等授权模块。
宿主是 .NET 8 + WPF + WebView2，界面层是原生 ES Module + Canvas，没有框架、没有打包器。

当前皮肤是 **TJB 仓鼠 · 电竞少年**，两套队服可切：**PEL 主场球衣** 和 **TXB 球衣 · 抱鱼**。角色站在一块等距 3D 键盘后面，敲真键盘它会跟着敲；另外自带一段「三句音频轮流播 + 字幕」的循环语音。

## 下载（直接能用）

不打算编译的话，直接下打好的包：

**[baixiaotun-pet-1.0-windows-x64.zip](https://github.com/PEIDACHUI/baixiaotun-pet/releases/download/v1.0.0/baixiaotun-pet-1.0-windows-x64.zip)**（≈75MB，自包含，免装 .NET）

解压后双击 `启动桌宠.bat`，或进 `app\` 双击 `白小豚桌宠1.0版.exe`。Win10 21H2 / Win11 自带 WebView2 运行时，不用额外装。

## 怎么跑

- **1.0 版首发只发 Windows 版**（Mac 版暂缓，见下文）。
- 直接双击根目录的 `启动桌宠.bat`，或进 `app\` 双击 `白小豚桌宠1.0版.exe`。
- `app\` 是自包含发布目录（约 170MB），目标机不需要装 .NET。
- 右键桌宠（或托盘图标）弹全部菜单：显示/隐藏、置顶、点击穿透、**键鼠联动**、**悬停语音**、**摸鱼模式**、缩放、角色与换装、回到右下角、开机自启、打开皮肤目录、重新加载皮肤、退出。
- **按住仓鼠的脑袋** 会伸手抚摸它：眯眼笑 + 爱心 + 「呼噜呼噜……」，松手回到待机。

## macOS 版（暂停中，源码保留）

> 1.0 版只发 Windows。Mac 版代码写完了，但真机打包出来的 App 打不开，暂时搁置；`mac/` 源码留着，等以后有 Mac 环境再调。

同一套 `web/` 前端，换了个宿主：Windows 是 .NET 8 + WPF + WebView2，macOS 是 **Electron**（`mac/`）。

- 代码一份、界面一套：`web/src/bridge.js` 同时认 WebView2 的 `window.chrome.webview` 和 macOS 侧 preload 注入的 `window.petHost`，所以前端一行都不用改。
- 透明无边框窗口、拖拽、点击穿透、菜单栏图标 + 右键菜单、缩放、换装、悬停语音、摸鱼模式、摸头互动，全部与 Windows 版一致；窗口还额外 `setVisibleOnAllWorkspaces`，切桌面也能跟着。
- macOS 没有 Dock 图标（`LSUIElement`），只在**菜单栏**有个小仓鼠图标，点它 / 右键它出菜单。
- 键鼠联动在 mac 上走 `uiohook-napi` 的预编译 Node-API 二进制，需要「系统设置 → 隐私与安全性 → 辅助功能」授权；没授权时菜单项自动置灰，不影响其它功能。
- 皮肤会复制到 `~/Library/Application Support/白小豚桌宠/skins/`，改完点「重新加载皮肤」。

**怎么出 DMG**：Apple 的 `hdiutil` 只有 macOS 有，DMG 必须在 Mac 上封。所以给了 `dist-mac/一键生成DMG.command`——在 Mac 上双击它，脚本会下载 Electron 运行时、拼装 `.app`、临时签名（`codesign -s -`）、`hdiutil` 打包，最后把 `白小豚桌宠1.0版.dmg` 放到桌面并自动打开。全程只用系统自带工具，不需要装 node / Xcode。

在 Mac 上本地开发可以直接 `cd mac && npm i electron && npx electron .`。

## 键鼠联动（核心功能）

原版那个「圆的」键盘/鼠标效果，在本项目里是这样落地的：

| 真实操作 | 桌宠上的反应 |
| --- | --- |
| 敲任意键 | 等距 3D 键盘上对应的键帽下沉点亮、头顶弹出键帽气泡（可同时 6 个）、角色切到敲击动作并随节奏抖动，打字越快抖得越猛 |
| 移动鼠标 | 桌面上的 3D 鼠标跟着真实光标走，角色朝光标方向偏身 |
| 左/右/中键 | 3D 鼠标对应按键下陷，角色小回弹 |
| 滚轮 | 滚轮高亮翻动，角色前后轻晃 |
| 点桌宠身上的键盘 | 等于按了那个键（手点键盘也能触发） |
| 前爪跟随 | 键在左半边用左爪、右半边用右爪，爪子滑到该键上方按一下再淡出 |

实现分两层：

- 宿主 `host/GlobalInputHook.cs`：`WH_KEYBOARD_LL` + `WH_MOUSE_LL` 全局钩子，只读不拦截（永远 `CallNextHookEx`），把虚拟键码翻成 W3C DOM code、鼠标位置归一化成 0~1，60fps 节流后经 `PostWebMessageAsJson` 推给前端。
- 前端 `web/src/desk.js`：等距投影 `project/unproject`、键位表、键帽三面体（skirt / front / top）、键帽气泡、3D 鼠标（外壳 + 左右键 + 滚轮）。
- 状态在 `web/src/input.js`：`pressed / flashes / buttons / typing`，宿主消息和（预览模式的）页面事件都汇到这儿。

舞台和原版对齐：560×440，键盘面板 (132,298) 296×76，投影常数 `D=540 / VA=0.68 / z=12.2`，键帽按下落 2.1px。

## 悬停语音（鼠标移上去说一句 + 字幕）

音频不再自己循环了，改成**鼠标每次移到仓鼠身上触发一句**：01 → 02 → 03 → 01 按顺序往下走，一次只播一个，播完就安静，等你下次再移上去。每段开始播的时候，文字自动显示在头顶气泡里，时长跟着音频走。

- 音频放在皮肤目录里：`skins/tjb/voice/01.mp3`、`02.mp3`、`03.mp3`。
- 清单在 `skins/tjb/manifest.json` 的 `voiceLoop`：

```json
"voiceLoop": {
  "mode": "hover",
  "enabled": true,
  "gap": 900,
  "items": [
    { "file": "voice/01.mp3", "text": "能别放屁吗" },
    { "file": "voice/02.mp3", "text": "喵喵 阿里嘎多" },
    { "file": "voice/03.mp3", "text": "wuo~ 传奇" }
  ]
}
```

- `mode`：`"hover"`（默认，移上去说一句）或 `"loop"`（老行为：一段接一段自动循环，配合 `gap` / `roundGap` 用）。
- `text` 就是那一刻气泡里显示的字，改字只改这里。
- 开关在右键菜单「悬停语音（鼠标移上去说一句 + 字幕）」；页面里按 `M` 静音会一起停掉。
- 「移到身上」是**按像素判断**的：停在透明边缘不算，按在键盘/桌面空白处也不会触发。
- 摸鱼模式下悬停不说话（那句 03 已经播过了），退出摸鱼恢复。
- 透明窗口里浏览器不一定派发 `pointerleave`，所以宿主每 80ms 轮询真实光标位置（`host/PetWindow.xaml.cs` 的 `StartCursorWatcher`），换算成窗口内归一化坐标推给前端，前端再用画布做像素命中——这样“进来/出去”一定准。
- 实现是 `web/src/voice.js`（`VoiceLoop.playNextOnce`）＋ `main.js` 的 `hoverVoice()`。

## 摸鱼模式（手动切换）

右键菜单「摸鱼模式（手动切换，播一句语音）」：

- **切进去**：单独播一句摸鱼语音（默认第 3 段 `voice/03.mp3`，字幕同步），表情切一下；这段时间悬停语音先歇着，不会一直叨叨。
- **切出来**：回到正常状态，鼠标移上去又能说话。
- 状态记在设置里，下次启动还是上次那个模式。

```json
"fishing": {
  "itemIndex": 2,
  "text": "摸鱼中……"
}
```

`itemIndex` 是 `voiceLoop.items` 的下标（从 0 数，2 就是 03）；把 `itemIndex` 去掉只会显示 `text` 文字、不出声。

## 抚摸互动（按住头）

**用鼠标按住仓鼠的脑袋不要动**，大约 0.2 秒后就会进入抚摸状态：

- 头顶出现一只手贴着毛发轻轻晃动，角色切到眯眼笑的表情、身体跟着手的节奏轻摆；
- 头两侧不断冒粉色小爱心往上升；
- 头顶气泡说一句抚摸台词（「呼噜呼噜……」「再摸一会儿。」「这个力度刚好。」「别停，就这儿。」随机）；
- **松手立刻回到待机**，手和爱心一起消失。

细节上的门道：

- 只有按在**头部**（角色上部约 44% 的区域，还要像素命中，透明处不算）才会进抚摸；按身体、脚、键盘都还是原来的点击/拖拽。
- 按住后**移动超过 16px** 会自动退出抚摸、转成正常拖窗口，不会卡住。
- 抚摸阈值是 220ms，拖动阈值头部 14px、其它区域 4px —— 所以「轻轻按住」和「拖动窗口」不会打架。
- 台词在 `manifest.json` 的 `lines.pet` 里改；手的图是 `web/hand.png`（换成真实手照片也行，程序按宽度等比缩放）。

实现：`web/src/pet.js` 的 `setPetting()` / `drawPetting()` / `headHitTest()`，`web/src/interaction.js` 里的 220ms 定时与阈值判断。

## 目录结构

```
ChunZhiPet-Rebuild/
├─ host/                     宿主（C# / WPF）
│  ├─ ChunZhiPet.csproj      net8.0-windows10.0.19041.0 + Microsoft.Web.WebView2
│  ├─ App.xaml(.cs)          启动、全局异常兜底
│  ├─ PetWindow.xaml(.cs)    透明置顶窗、拖拽、穿透、与前端通信
│  ├─ TrayController.cs      托盘图标 + 右键菜单 + 开机自启
│  ├─ AppSettings.cs         设置持久化（%LOCALAPPDATA%\ChunZhiPet-Rebuild\settings.json）
│  └─ SkinInfo.cs            扫描 skins 目录，供菜单列出角色/服装
├─ web/                      前端（浏览器可直接预览）
│  ├─ index.html / styles.css
│  ├─ paw.png / hand.png     前爪贴图 / 抚摸用的人手贴图
│  └─ src/
│     ├─ main.js             总调度：加载皮肤、表情节奏、待机台词、键鼠联动
│     ├─ skin.js             皮肤清单解析与图片预加载
│     ├─ pet.js              角色渲染（呼吸、敲击抖动、朝鼠标偏身、像素级命中）
│     ├─ desk.js             等距 3D 键盘 + 3D 鼠标 + 键帽气泡
│     ├─ input.js            键鼠状态（pressed / flashes / buttons / typing）
│     ├─ interaction.js      拖拽 / 左键互动 / 右键菜单
│     ├─ bubble.js           头顶气泡
│     ├─ voice.js            悬停语音 + 字幕（移上去说一句、顺序走、静音/隐藏挂起）
│     └─ bridge.js           与宿主通信（浏览器下自动降级为预览模式）
├─ skins/tjb/                TJB 仓鼠皮肤：PEL 主场球衣 / TXB 球衣·抱鱼 两套，各四张表情
│  └─ voice/                 悬停语音的三段 mp3（01/02/03）
├─ mac/                      macOS 宿主（Electron）
│  ├─ main.js                透明窗、托盘菜单、设置、光标轮询、静态服务、键鼠钩子挂载
│  ├─ preload.js             注入 window.petHost（对齐 WebView2 的消息接口）
│  ├─ inputhook.js           uiohook-napi → DOM code / 鼠标归一化
│  ├─ assets/                菜单栏模板图标（16/32）
│  ├─ build/icon.icns        应用图标
│  └─ tools/                 make-icns.js（生成 icns）、make-zip.js（带执行权限位的打包）
├─ dist-mac/                 Windows 上无法直接出 dmg，这里是「Mac 上一键生成」的分发目录
│  ├─ 一键生成DMG.command    下载 Electron → 拼 .app → 临时签名 → hdiutil 出 dmg
│  ├─ 使用说明.txt
│  └─ app/                   要打进 .app 的桌宠程序（main/preload/inputhook/web/skins/assets）
├─ docs/皮肤开发规范.md        换装/加角色的完整字段说明
└─ app/                      发布产物
```

## 和原版的差异

| 项目 | 原版 | Rebuild |
| --- | --- | --- |
| 宿主 | .NET Framework 4.0 WinForms + WebView2 | .NET 8 WPF + WebView2CompositionControl |
| 透明窗口 | 自研兼容渲染 | DirectComposition 合成，透明 + 鼠标事件都正常 |
| 前端 | Vite 打包的单文件压缩 JS | 原生 ES Module，逐模块可读、改完刷新即可 |
| 授权 | 激活码 + 云端插件签名 | 无（本地全功能） |
| 素材 | 身体/头部分离 + 头部 sheet 动画 | 支持 frames 整身 与 layers 身体+头部 两种模式 |
| 键鼠联动 | 全局监听 + 等距键盘/鼠标 | 同架构重写：全局钩子 → 3D 键帽/鼠标 → 角色动作，键位表按 DOM code 重建 |
| 角色 | 青稚 / 白小纯 | TJB 仓鼠（用户提供的 IP 形象，PEL / TXB 两套队服可切） |

透明窗口这块踩过一个坑，记一下：普通 WebView2 控件在 WPF 的 `AllowsTransparency=True` 窗口里能画出来，但**鼠标事件全被吃掉**（点击、右键都进不了页面）；换成 `WebView2CompositionControl` 并给项目加 `net8.0-windows10.0.19041.0` 目标框架后，透明和输入同时正常。

## 重新编译

```powershell
cd host
dotnet build -c Release
dotnet publish -c Release -r win-x64 --self-contained true -o ..\app
```

## 二次开发常改的位置

- 窗口大小：`host/PetWindow.xaml.cs` 里的 `BaseWidth / BaseHeight`，以及皮肤 `manifest.json` 的 `canvas`。
- 呼吸/弹跳手感：`web/src/pet.js` 的 `breathe` 与 `bounce`。
- 眨眼与待机台词频率：`web/src/main.js` 的 `scheduleBlink()` / `scheduleIdle()`。
- 换装逻辑：`web/src/main.js` 的 `changeOutfit()`，菜单入口在 `host/TrayController.cs`。
- 台词与语音：皮肤 `manifest.json` 的 `lines` / `voice`。
- 抚摸手感（触发时长、头部范围、手的大小/晃动幅度）：`web/src/pet.js` 的 `drawPetting()` 与 `web/src/interaction.js` 的 220ms / 14px / 16px。
- 悬停语音的内容、顺序、字幕：`manifest.json` 的 `voiceLoop`（音频丢进 `skins/<skinId>/voice/` 即可）。

## 还没做的（原版有）

猫伙伴跟随与惊吓逃窜、场景板（`scenario-board`）、语音挑选器、打赏/支持页、头部 sheet 动画播放器。
这些都在这次「角色形象与换装」范围之外，需要的话可以继续加，引擎侧已经留好了图层与状态机的口子。