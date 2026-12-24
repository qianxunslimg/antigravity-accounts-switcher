<div align="center">

<img src="media/icon.png" width="96" height="96" alt="Antigravity Account Hub Icon" />

# Antigravity Account Hub

**开源、轻量、现代的 VS Code Antigravity 多账号配额监控、无缝切号与定时唤醒插件**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](LICENSE)
[![Open Source](https://img.shields.io/badge/100%25-Open%20Source-38bdf8.svg)](https://github.com/qianxunslimg/antigravity-accounts-manager)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.96.0-007ACC.svg)](https://code.visualstudio.com/)

[简体中文](#简体中文) · [English](#english)

</div>

---

## 简体中文

**Antigravity Account Hub** 是一款完全开源（MIT）的 VS Code 扩展，用于在编辑器内一站式管理多个 Antigravity 账号，实时掌握 5 小时与每周额度变化，一键无缝切号，并支持按日历或固定间隔自动唤醒额度周期。

> **100% 开源透明**：所有源码、OAuth 流程与本地凭据读写逻辑完全公开可审计，**不经过任何第三方中转服务器**，账号凭据仅保存在本机 `~/.antigravity-accounts-manager/accounts.json`（`0600` 权限）。

### 核心特性

| 能力 | 说明 |
| :--- | :--- |
| **状态栏实时监控** | 状态栏常驻当前账号 Gemini `5h / Wk` 余量，悬停展示全部账号进度条、重置倒计时与颜色预警 |
| **现代 Bento 控制台** | 顶部三格概览（当前生效 / 账号总览 / 最近重置）+ 卡片/列表双视图，刷新自动保持筛选与排序状态 |
| **全套餐 & 异常识别** | 同时支持个人 **PRO / FREE** 与企业 **Workspace Team**；自动识别 `401 / invalid_grant` 停用号，并为 `VALIDATION_REQUIRED` 提供「去验证 ↗」直达入口 |
| **无缝切号 & 自动导入** | 首次启动自动导入本机已登录的 Antigravity 账号，支持标准 Google OAuth 一键添加，切号同步本地凭据并可选原地热重载后台服务 |
| **即时唤醒 & 定时唤醒** | 支持一键立即唤醒（带网络/5xx 自动重试）及按星期/时间点或固定间隔自动唤醒，内置完整执行历史记录 |
| **隐私脱敏模式** | 工具栏内置「小眼睛」一键隐藏邮箱敏感信息（状态持久化），录屏或截图分享更安心 |

### 安装方式

- **VS Code 插件市场**：在扩展商店搜索 **`Antigravity Account Hub`**（或 `qianxunslimg.antigravity-account-hub`）直接安装。
- **手动安装 `.vsix`**：从 [GitHub Releases](https://github.com/qianxunslimg/antigravity-accounts-manager/releases) 下载最新 `.vsix`，执行：
  ```bash
  code --install-extension antigravity-account-hub-0.1.0.vsix --force
  ```

### 本地开发与构建

```bash
npm install
npm run compile
npm test
npm run package
```

---

## English

**Antigravity Account Hub** is a 100% open-source (MIT) VS Code extension for managing multiple Antigravity accounts directly inside VS Code — with real-time 5-hour and weekly quota tracking, seamless account switching, and automated wakeup scheduling.

> **Open Source & Local-First**: All source code is publicly auditable. Credentials are stored strictly on your local machine (`~/.antigravity-accounts-manager/accounts.json`, mode `0600`) with zero third-party proxy or telemetry servers.

### Highlights

- **Live Status Bar Metrics**: Displays active Gemini `5h / Wk` remaining percentages with a rich multi-account hover card and reset countdowns.
- **Clean Bento Dashboard**: 3-tile overview header (Active Account, Account Health Breakdown, Next Reset), responsive Grid/List views, persistent filter & sort state, and one-click **Privacy Mask** (eye toggle) for safe screen sharing.
- **Personal Pro, Free & Workspace Team**: Accurate 5-hour and weekly quota tracking, automatic detection of revoked/disabled (`401` / `invalid_grant`) accounts, and one-click Google verification links for `VALIDATION_REQUIRED` accounts.
- **Auto-Import & Seamless Switching**: Automatically imports the currently signed-in local Antigravity account on launch, supports direct Google OAuth login, and syncs local credentials with optional background language server hot-reload.
- **Instant & Scheduled Wakeup**: One-click wakeup with retry plus calendar / fixed-interval scheduled wakeup tasks with execution history.

### Installation

- Search for **`Antigravity Account Hub`** (`qianxunslimg.antigravity-account-hub`) in the VS Code Marketplace.
- Or download the `.vsix` package from [GitHub Releases](https://github.com/qianxunslimg/antigravity-accounts-manager/releases) and run:
  ```bash
  code --install-extension antigravity-account-hub-0.1.0.vsix --force
  ```

### Development

```bash
npm install
npm run compile
npm test
npm run package
```

---

## License

[MIT](LICENSE) © [qianxunslimg](https://github.com/qianxunslimg)
