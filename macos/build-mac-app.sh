#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RELEASE_DIR="$ROOT_DIR/release"
APP_NAME="HoopVision 战术分析"
APP_BUNDLE="$RELEASE_DIR/$APP_NAME.app"
DMG_STAGING="$RELEASE_DIR/dmg-staging"
DMG_PATH="$RELEASE_DIR/HoopVision-macOS-arm64.dmg"
ICONSET_DIR="$RELEASE_DIR/AppIcon.iconset"

cd "$ROOT_DIR"

echo "[1/5] Preparing release directories..."
rm -rf "$APP_BUNDLE" "$DMG_STAGING" "$ICONSET_DIR" "$DMG_PATH" "$RELEASE_DIR/icon_1024.png"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/web"
mkdir -p "$ICONSET_DIR"

echo "[2/5] Generating macOS app icon..."
swift "$ROOT_DIR/macos/make_icon.swift" "$RELEASE_DIR/icon_1024.png"
sips -z 16 16     "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_16x16.png" >/dev/null
sips -z 32 32     "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_16x16@2x.png" >/dev/null
sips -z 32 32     "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_32x32.png" >/dev/null
sips -z 64 64     "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_32x32@2x.png" >/dev/null
sips -z 128 128   "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_128x128.png" >/dev/null
sips -z 256 256   "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_128x128@2x.png" >/dev/null
sips -z 256 256   "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_256x256.png" >/dev/null
sips -z 512 512   "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
sips -z 512 512   "$RELEASE_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_512x512.png" >/dev/null
cp "$RELEASE_DIR/icon_1024.png" "$ICONSET_DIR/icon_512x512@2x.png"
python3 "$ROOT_DIR/macos/pack_icns.py" "$ICONSET_DIR" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

echo "[3/5] Compiling native Swift desktop shell..."
swiftc -O -target arm64-apple-macosx13.0 \
  -framework AppKit \
  -framework WebKit \
  -framework UniformTypeIdentifiers \
  "$ROOT_DIR/macos/HoopVisionMain.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/HoopVision"

echo "[4/5] Copying web bundle, Info.plist, and signing app..."
cp "$ROOT_DIR/macos/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp -R "$ROOT_DIR/web/." "$APP_BUNDLE/Contents/Resources/web/"
codesign --force --deep --sign - "$APP_BUNDLE"

echo "[5/5] Packaging DMG installer..."
mkdir -p "$DMG_STAGING"
cp -R "$APP_BUNDLE" "$DMG_STAGING/"
ln -s /Applications "$DMG_STAGING/Applications"
hdiutil create -volname "$APP_NAME" -srcfolder "$DMG_STAGING" -ov -format UDZO "$DMG_PATH" >/dev/null

rm -rf "$DMG_STAGING" "$ICONSET_DIR" "$RELEASE_DIR/icon_1024.png"

echo "Build complete!"
ls -lh "$RELEASE_DIR"
