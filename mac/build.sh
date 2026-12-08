#!/bin/bash
# 白小豚桌宠 · macOS 打包（在 Mac 上执行）
# 拼 .app → ad-hoc 签名 → DMG。全程只用系统自带工具 + 本地 Electron 运行时。
#
# 用法：
#   ./mac/build.sh              # 出 dist/白小豚桌宠1.0版-macOS.dmg
#   ./mac/build.sh --no-dmg     # 只拼 .app
#   ./mac/build.sh --install    # 拼完顺带复制到 /Applications 并启动
set -euo pipefail

MAC="$(cd "$(dirname "$0")" && pwd)"          # .../mac
ROOT="$(cd "$MAC/.." && pwd)"                 # 仓库根（含 web/ skins/）

APP_NAME="白小豚桌宠"
APP_ID="com.dingge.baixiaotunpet"
VER="1.0.0"
BUILD="$MAC/build"
DIST="$ROOT/dist"
APPDIR="$BUILD/${APP_NAME}.app"
HOST="$MAC/host"

[ -d "$ROOT/web" ] || { echo "缺少 $ROOT/web"; exit 1; }
[ -d "$ROOT/skins" ] || { echo "缺少 $ROOT/skins"; exit 1; }
mkdir -p "$BUILD" "$DIST"

# ---- 1) 依赖：uiohook-napi（键鼠联动）缺了就装 ----
if [ ! -d "$HOST/node_modules/uiohook-napi" ]; then
  echo "安装 uiohook-napi …"
  ( cd "$HOST" && npm install --omit=dev --registry=https://registry.npmmirror.com --no-fund --no-audit )
fi

# ---- 2) Electron 运行时：优先用缓存，没有就让 npm 拉 ----
ZIP=$(ls ~/Library/Caches/electron/*/electron-v*-darwin-arm64.zip 2>/dev/null | sort | tail -1 || true)
if [ -z "$ZIP" ] && [ "$(uname -m)" = "x86_64" ]; then
  ZIP=$(ls ~/Library/Caches/electron/*/electron-v*-darwin-x64.zip 2>/dev/null | sort | tail -1 || true)
fi
if [ -n "$ZIP" ]; then
  echo "运行时: $(basename "$ZIP")"
  rm -rf "$BUILD/runtime"; mkdir -p "$BUILD/runtime"
  unzip -q "$ZIP" -d "$BUILD/runtime"
  rm -rf "$APPDIR"
  mv "$BUILD/runtime/Electron.app" "$APPDIR"
else
  echo "缓存里没有运行时，用 npm 拉 Electron 37 …"
  TMP="$BUILD/npm-electron"
  rm -rf "$TMP"; mkdir -p "$TMP"
  ( cd "$TMP" && npm install electron@37.10.3 --registry=https://registry.npmmirror.com --no-fund --no-audit >/dev/null )
  rm -rf "$APPDIR"
  cp -R "$TMP/node_modules/electron/dist/Electron.app" "$APPDIR"
fi

# ---- 3) 程序本体 ----
RES="$APPDIR/Contents/Resources"
rm -rf "$RES/default_app.asar" "$RES/app"
mkdir -p "$RES/app"
cp -R "$HOST/." "$RES/app/"
rm -rf "$RES/app/build"
cp -R "$ROOT/web" "$RES/app/web"
cp -R "$ROOT/skins" "$RES/app/skins"
cp -f "$ROOT/icon.icns" "$RES/icon.icns" 2>/dev/null || true

# ---- 4) 应用信息 ----
P="$APPDIR/Contents/Info.plist"
set_str() { plutil -replace "$1" -string "$2" "$P" >/dev/null 2>&1 || plutil -insert "$1" -string "$2" "$P" >/dev/null 2>&1; }
set_bool() { plutil -replace "$1" -bool "$2" "$P" >/dev/null 2>&1 || plutil -insert "$1" -bool "$2" "$P" >/dev/null 2>&1; }
set_str CFBundleName "$APP_NAME"
set_str CFBundleDisplayName "$APP_NAME"
set_str CFBundleIdentifier "$APP_ID"
set_str CFBundleShortVersionString "$VER"
set_str CFBundleVersion "1"
set_str CFBundleIconFile "icon.icns"
set_str NSHumanReadableCopyright "白小豚桌宠 1.0 版"
set_bool LSUIElement true
set_bool NSHighResolutionCapable true
plutil -lint "$P" >/dev/null

# ---- 5) 签名（ad-hoc）----
xattr -cr "$APPDIR" 2>/dev/null || true
codesign --force --deep --sign - --timestamp=none "$APPDIR" >/dev/null 2>&1 || echo "签名告警（通常仍可运行）"
echo "已生成: $APPDIR  ($(du -sh "$APPDIR" | cut -f1))"

# ---- 6) DMG ----
if [ "${1:-}" != "--no-dmg" ]; then
  STAGE="$BUILD/dmg"
  rm -rf "$STAGE"; mkdir -p "$STAGE"
  cp -R "$APPDIR" "$STAGE/"
  ln -s /Applications "$STAGE/Applications"
  DMG="$DIST/${APP_NAME}1.0版-macOS.dmg"
  rm -f "$DMG"
  hdiutil create -volname "${APP_NAME} 1.0" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
  xattr -cr "$DMG" 2>/dev/null || true
  echo "已生成: $DMG ($(du -h "$DMG" | cut -f1))"
fi

# ---- 7) 安装 ----
if [ "${1:-}" = "--install" ]; then
  pkill -f "白小豚桌宠.app/Contents/MacOS/Electron" 2>/dev/null || true
  rm -rf "/Applications/${APP_NAME}.app"
  cp -R "$APPDIR" "/Applications/${APP_NAME}.app"
  xattr -cr "/Applications/${APP_NAME}.app" 2>/dev/null || true
  open "/Applications/${APP_NAME}.app"
  echo "已安装到 /Applications 并启动"
fi