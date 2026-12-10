#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="7note"
BUILD_DIR="$ROOT/build"
APP_BUNDLE="$BUILD_DIR/$APP_NAME.app"
CONTENTS="$APP_BUNDLE/Contents"
VERSION="$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$ROOT/macos/Info.plist")"
DMG_PATH="$BUILD_DIR/${APP_NAME}-v${VERSION}-universal.dmg"
STAGE_DIR="$BUILD_DIR/dmg-stage"

echo "==> [1/5] Building web editor bundle (v$VERSION)..."
cd "$ROOT/web"
if [ ! -d "node_modules" ]; then
  npm install --no-audit --no-fund
fi
npm run build

echo "==> [2/5] Ensuring AppIcon.icns..."
ICON_FILE="$ROOT/macos/AppIcon.icns"
if [ ! -f "$ICON_FILE" ] || [ "$ROOT/scripts/make_icon.swift" -nt "$ICON_FILE" ]; then
  ICONSET_DIR="$BUILD_DIR/AppIcon.iconset"
  rm -rf "$ICONSET_DIR"
  swift "$ROOT/scripts/make_icon.swift" "$ICONSET_DIR"
  iconutil -c icns "$ICONSET_DIR" -o "$ICON_FILE"
  rm -rf "$ICONSET_DIR"
fi

echo "==> [3/5] Compiling Universal Swift binary (arm64 + x86_64)..."
rm -rf "$APP_BUNDLE" "$BUILD_DIR/${APP_NAME}-arm64" "$BUILD_DIR/${APP_NAME}-x86_64"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources/web"

swiftc -O -target arm64-apple-macos13.0 \
  -framework Cocoa \
  -framework WebKit \
  -framework UniformTypeIdentifiers \
  "$ROOT"/macos/Sources/*.swift \
  -o "$BUILD_DIR/${APP_NAME}-arm64"

swiftc -O -target x86_64-apple-macos13.0 \
  -framework Cocoa \
  -framework WebKit \
  -framework UniformTypeIdentifiers \
  "$ROOT"/macos/Sources/*.swift \
  -o "$BUILD_DIR/${APP_NAME}-x86_64"

lipo -create \
  "$BUILD_DIR/${APP_NAME}-arm64" \
  "$BUILD_DIR/${APP_NAME}-x86_64" \
  -output "$CONTENTS/MacOS/$APP_NAME"
rm -f "$BUILD_DIR/${APP_NAME}-arm64" "$BUILD_DIR/${APP_NAME}-x86_64"

echo "==> [4/5] Assembling & ad-hoc signing $APP_NAME.app..."
cp "$ROOT/macos/Info.plist" "$CONTENTS/Info.plist"
cp "$ICON_FILE" "$CONTENTS/Resources/AppIcon.icns"
cp -R "$ROOT/web/dist/." "$CONTENTS/Resources/web/"
codesign --force --deep --sign - "$APP_BUNDLE"

if [ -d "/Applications/$APP_NAME.app" ]; then
  rm -rf "/Applications/$APP_NAME.app"
  cp -R "$APP_BUNDLE" "/Applications/$APP_NAME.app"
fi

echo "==> [5/6] Creating Universal ZIP archive (for in-app auto-update)..."
ZIP_PATH="$BUILD_DIR/${APP_NAME}-v${VERSION}-universal.zip"
rm -f "$ZIP_PATH"
ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_PATH"
ZIP_SHA256="$(shasum -a 256 "$ZIP_PATH" | awk '{print $1}')"

echo "==> [6/6] Creating compressed DMG installer..."
rm -rf "$STAGE_DIR" "$DMG_PATH"
mkdir -p "$STAGE_DIR"
cp -R "$APP_BUNDLE" "$STAGE_DIR/"
ln -s /Applications "$STAGE_DIR/Applications"

cat > "$STAGE_DIR/首次打开说明.txt" <<EOF
7note v${VERSION} 安装说明（macOS 13 及以上，支持 Apple Silicon & Intel）

1. 将 7note.app 拖入右侧 Applications（应用程序）文件夹完成安装/覆盖升级。
2. 首次打开如果提示「无法验证开发者」或「已损坏，无法打开」（因未经过 Apple 公证）：
   - 方式 A：打开「系统设置 → 隐私与安全性」，在底部找到 7note 点击「仍要打开」；
   - 方式 B：打开「终端」粘贴运行下面一行命令后即可正常双击打开：
     xattr -cr /Applications/7note.app
EOF

hdiutil create \
  -volname "7note v${VERSION}" \
  -srcfolder "$STAGE_DIR" \
  -ov \
  -format UDZO \
  "$DMG_PATH" >/dev/null

rm -rf "$STAGE_DIR"

echo ""
echo "Universal ZIP ready: $ZIP_PATH"
echo "ZIP SHA-256: $ZIP_SHA256"
echo "Universal DMG ready: $DMG_PATH"
lipo -info "$APP_BUNDLE/Contents/MacOS/$APP_NAME"
ls -lh "$ZIP_PATH" "$DMG_PATH"
