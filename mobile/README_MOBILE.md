# HoopVision 手机端（Android APK & iOS IPA）打包说明

本目录已为您准备好完整的 **原生 Android 工程** 与 **原生 iOS 工程**，且已同步全部 54+ 国际/NCAA 5v5 技战术、离线 GIF 导出与本地视频自动分析引擎。

## 为什么当前本机未能直接生成 `.apk` 和 `.ipa`？
- **安卓 `.apk`**：当前 Mac 未安装 **JDK（Java 17）** 与 **Android SDK / Gradle**。
- **苹果 `.ipa`**：当前 Mac 仅安装了 Command Line Tools，未安装完整的 **Xcode.app**（缺少 `iphoneos` iOS SDK）。

---

## 方式一：零配置云端自动产出 APK + IPA（推荐，无需在本机安装 Xcode/Android Studio）

1. 将整个 `hoopvision-tactics` 文件夹推送到您的 GitHub 仓库（`main` 分支）。
2. 打开仓库的 **Actions** 页面，运行 **Build Android APK & iOS IPA**（配置文件位于 `.github/workflows/build-mobile.yml`）。
3. 约 3–5 分钟后，在页面底部 **Artifacts** 直接下载：
   - `HoopVision-android-apk`（安卓 `.apk`，传到安卓手机直接点击安装）
   - `HoopVision-iOS-ipa`（苹果 `.ipa`，使用 **AltStore / Sideloadly / 爱思助手** 或 Xcode 签名后安装到 iPhone）

---

## 方式二：在本机打包

### 安卓 APK
1. 安装 [Android Studio](https://developer.android.com/studio)（自带 JDK 17 与 Android SDK）。
2. 用 Android Studio 打开 `mobile/android`，点击菜单 **Build → Build Bundle(s) / APK(s) → Build APK(s)**，或执行：
   ```bash
   bash mobile/android/build-apk.sh
   ```
   生成的安装包将输出到 `release/HoopVision-android.apk`。

### 苹果 iOS IPA
1. 从 Mac App Store 安装完整版 **Xcode**，并安装 `brew install xcodegen`。
2. 执行：
   ```bash
   bash mobile/ios/build-ipa.sh
   ```
   生成的安装包将输出到 `release/HoopVision-iOS-unsigned.ipa`；或在 Xcode 中打开 `mobile/ios/HoopVisioniOS.xcodeproj`，在 **Signing & Capabilities** 选择您的 Apple ID，连接 iPhone 直接点击 **Run (▶)** 即可真机安装。
