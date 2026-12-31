<div align="center">

<img src="media/icon.png" width="96" height="96" alt="Antigravity Accounts Switcher" />

# Antigravity Accounts Switcher

**在 VS Code 中一站式管理 Antigravity 多账号、实时查看配额、无缝切号与定时唤醒。**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=flat-square)](LICENSE)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.96-007ACC?style=flat-square)](https://code.visualstudio.com/)
[![GitHub](https://img.shields.io/badge/GitHub-qianxunslimg-181717?style=flat-square&logo=github)](https://github.com/qianxunslimg/antigravity-accounts-switcher)

**简体中文** · [English](https://github.com/qianxunslimg/antigravity-accounts-switcher/blob/main/README.en.md) · [Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases)

</div>

---

## 📸 界面预览

<p align="center">
  <img src="media/preview-dashboard.png" alt="Antigravity Accounts Switcher 主看板预览" width="100%" />
</p>

<details>
<summary>展开查看「定时唤醒」管理面板</summary>

<p align="center">
  <img src="media/preview-wakeup.png" alt="Antigravity Accounts Switcher 定时唤醒面板" width="100%" />
</p>

</details>

## ✨ 核心特性

- **📊 状态栏实时配额**：底部状态栏常驻当前账号 Gemini `5h / Wk` 余量，悬停可查看全部账号进度条、颜色提醒与重置倒计时。
- **🧩 清晰 Bento 控制台**：顶部三格概览（当前生效 / 账号总览 / 最近重置）搭配卡片与列表双视图，筛选、排序与视图状态自动持久化。
- **🎯 全套餐与状态识别**：支持个人 **PRO / FREE** 与企业 **Workspace Team** 账号；实时检测 `401 / invalid_grant` 失效状态，并为 `VALIDATION_REQUIRED` 提供「去验证 ↗」快捷入口。
- **⚡ 即时唤醒 & 定时唤醒**：支持一键立即唤醒（含失败自动重试），也可按星期/时刻或固定间隔配置定时唤醒任务，并保留完整执行记录。
- **🔀 无缝切号 & 自动导入**：支持 Linux 与 Windows；启动时自动识别并导入本机已登录的 Antigravity 账号，同时支持 Google OAuth 一键添加；切号自动同步系统凭据库（Linux Keyring / Windows 凭据管理器）与本地文件并支持原地热重载后台服务。
- **👁️ 隐私脱敏模式**：工具栏一键隐藏所有账号邮箱（如 `25***b@gm***.com`），方便录屏与截图分享。

## 🛡️ 隐私与本地存储

- 项目基于 **MIT 协议完全开源**，代码透明可审计。
- 所有账号凭据与配置仅存储在本地（`~/.antigravity-accounts-manager/accounts.json`，`0600` 权限），直接与官方接口通信，不收集任何遥测数据。

## 🚀 安装方式

1. **VS Code 扩展商店**：搜索 **`Antigravity Accounts Switcher`**（ID：`qianxunslimg.antigravity-accounts-switcher`）直接安装。
2. **手动安装 `.vsix`**：从 [GitHub Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases) 下载安装包后执行：
   ```bash
   code --install-extension antigravity-accounts-switcher-0.1.1.vsix --force
   ```

## 🛠️ 本地开发

```bash
npm install
npm run compile
npm test
npm run package
```

---

<div align="center">

MIT © [qianxunslimg](https://github.com/qianxunslimg)

</div>
