# DeskTodo

一款极致轻量、启动飞快的跨端待办清单与静默强提醒软件（基于 Tauri v2 + Rust + React），支持 **Windows 11 桌面底层常驻** 与 **Android 移动端**。

## 核心特性

- **Windows 桌面底层常驻**：贴在 Windows 桌面底层，不占任务栏与 `Alt+Tab`，防 `Win+D` 误收起，支持开机自启、托盘驻留、位置锁定、内容自增高与四边/角落自由缩放。
- **Android 移动端适配**：单页响应式布局与安全区适配，保留完整角色气泡与双视觉风格/深浅色主题；支持 **Android 跨应用原生悬浮气泡卡片**（基于 `SYSTEM_ALERT_WINDOW` + `AlarmManager` 精准定时与开机自动恢复，到点直接浮在其他 App 或桌面壁纸上方、不抢焦点、可拖动、未授悬浮窗权限时自动降级高优先级系统通知），并支持手机本地文件流导入自定义立绘与节假日 JSON。
- **双主题风格一键切换**：
  - **无框悬浮胶囊**：彻底去大框，每条待办独立悬浮在桌面上，静态/动态壁纸（含 Wallpaper Engine）皆通透干净。
  - **角色联动二次元手账**：动漫描边 + 波浪蕾丝顶栏 + 角色主题色自动联动（大肥鱼海盐蓝白 / 哈基米星光紫金 / 小栈薄荷青金），支持浅色与深色模式。
- **静默、不可忽视的置顶提醒弹窗**：
  - 默认静音（可选轻提示音），弹出不抢键盘焦点，**永不自动消失**直到点击「已完成」或「稍后再提醒（5/10/15 分钟）」。
  - 支持「二次元角色气泡」与「极简纯卡片」切换，内置原创 Q 版透明立绘 **「大肥鱼」「哈基米」「小栈」**，并支持导入本地 `PNG / GIF / WebP` 自定义角色、编辑三态台词（首次 / 推迟催促 / 完成夸奖）以及自由调节桌面与弹窗立绘尺寸。
- **轻量任务与国内工作日调度**：
  - 支持单次、每天、每周几、**中国法定节假日与调休补班工作日**（内置 2026–2027 年节假日表并支持导入 JSON 更新）。
  - 循环任务跨天自动复位、同日重启与锁屏/休眠唤醒自动补弹、纯本地原子 JSON 离线存储。

## 切换桌面角色

打开 **设置 → 角色与台词**，点击角色卡片即可切换桌面挂件和提醒弹窗的立绘。选择「角色联动二次元手账」时，主题色也会跟着变化。

| 大肥鱼（默认） | 哈基米 | 小栈 |
| :---: | :---: | :---: |
| <img src="src/assets/mascots/dafeiyu.png" alt="大肥鱼" width="128"> | <img src="src/assets/mascots/hajimi.png" alt="哈基米" width="128"> | <img src="src/assets/mascots/xiaozhan.png" alt="抱着待办本的猫头鹰小栈" width="128"> |
| 海盐蓝白 | 星光紫金 | 薄荷青金 |

升级后会自动补齐新角色，保留当前选择和已编辑的台词。小栈为首次提醒、推迟后催促和完成夸奖各准备了两句台词。

## 本地开发与构建

```powershell
# 安装前端依赖
pnpm install

# 启动本地开发服务（热更新 + 桌面端）
pnpm tauri dev

# 运行前后端单元测试
pnpm vitest run
cargo test --manifest-path src-tauri/Cargo.toml

# 构建 Windows Release 独立可执行文件
pnpm tauri build --no-bundle

# 构建 Android Debug APK（aarch64 真机，自带调试签名）
pnpm tauri android build --debug --apk --target aarch64

# 通过 USB 调试安装到安卓手机
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

### Android 构建前置环境与使用说明

- **环境要求**：Node.js 20+ / pnpm、JDK 17（`JAVA_HOME`）、Android SDK（含 Platform 37 / Build-Tools 37 / Platform-Tools，`ANDROID_HOME`）、Android NDK r27（`NDK_HOME`），以及 Rust Android 编译目标（`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`）。
- **权限与保活**：
  - 首次在 Android 打开后，前往 **设置 → 提醒与弹窗** 开启「**跨应用悬浮气泡弹窗（显示在其他应用上层）**」权限，即可在任意其他 App 或桌面壁纸上方直接弹出可拖动的角色提醒气泡卡片；可用「3秒后弹出（切桌面测）」立刻验证。
  - 同时建议授予「通知权限」与「精确闹钟」权限；国产安卓机型建议在系统设置中为 DeskTodo 开启「允许自启动」与「电池无限制」，确保退后台或重启手机后准时弹出。
