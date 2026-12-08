#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
ANDROID_DIR="$ROOT_DIR/mobile/android"
ASSETS_WEB="$ANDROID_DIR/app/src/main/assets/web"
RELEASE_DIR="$ROOT_DIR/release"

mkdir -p "$ASSETS_WEB" "$RELEASE_DIR"
rm -rf "$ASSETS_WEB"/*
cp -R "$ROOT_DIR/web/." "$ASSETS_WEB/"

cd "$ANDROID_DIR"
if [ -x "./gradlew" ]; then
  ./gradlew assembleRelease
elif command -v gradle >/dev/null 2>&1; then
  gradle assembleRelease
else
  echo "未检测到 Gradle / Android SDK。请安装 Android Studio 打开 $ANDROID_DIR 并点击 Build -> Build APK(s)，或推送到 GitHub 自动构建。"
  exit 1
fi

cp "$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk" "$RELEASE_DIR/HoopVision-android.apk"
echo "已生成安卓安装包: $RELEASE_DIR/HoopVision-android.apk"
