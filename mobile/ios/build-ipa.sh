#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
IOS_DIR="$ROOT_DIR/mobile/ios"
RES_WEB="$IOS_DIR/Resources/web"
RELEASE_DIR="$ROOT_DIR/release"

mkdir -p "$RES_WEB" "$RELEASE_DIR"
rm -rf "$RES_WEB"/*
cp -R "$ROOT_DIR/web/." "$RES_WEB/"

if [ ! -d "/Applications/Xcode.app" ]; then
  echo "未检测到完整版 Xcode.app（缺少 iOS SDK）。请从 App Store 安装 Xcode，或使用 .github/workflows/build-mobile.yml 在 GitHub Actions 自动生成 IPA。"
  exit 1
fi

cd "$IOS_DIR"
if command -v xcodegen >/dev/null 2>&1; then
  xcodegen generate
fi

xcodebuild -project HoopVisioniOS.xcodeproj -scheme HoopVisioniOS -configuration Release \
  -sdk iphoneos -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build

mkdir -p build/Payload
cp -R build/Build/Products/Release-iphoneos/HoopVision.app build/Payload/
(cd build && zip -qr "$RELEASE_DIR/HoopVision-iOS-unsigned.ipa" Payload)
echo "已生成 iOS 安装包: $RELEASE_DIR/HoopVision-iOS-unsigned.ipa"
