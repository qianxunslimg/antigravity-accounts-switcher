<div align="center">

<img src="media/icon.png" width="104" height="104" alt="Antigravity Accounts Switcher" />

# 🪐 Antigravity Accounts Switcher

**让你的 Antigravity 多账号配额「浮」在眼前——开源、零反代、装上即用。**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=flat-square)](LICENSE)
[![Open Source](https://img.shields.io/badge/Source-100%25%20Open-38bdf8?style=flat-square)](https://github.com/qianxunslimg/antigravity-accounts-switcher)
[![Zero Proxy](https://img.shields.io/badge/Network-Direct%20Only-a78bfa?style=flat-square)](#安全与透明)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.96-007ACC?style=flat-square)](https://code.visualstudio.com/)

**简体中文** · [English](https://github.com/qianxunslimg/antigravity-accounts-switcher/blob/main/README.en.md) · [Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases)

</div>

---

## 为什么做这个插件？

手头有好几个 Antigravity 账号（个人 PRO、FREE、Workspace Team），每天都在经历：
- 👀 不知道当前号还剩多少 **5H / 每周额度**，写到一半突然撞墙；
- ⏰ 新周期刷新了却忘了发第一条消息，**周额度计时器一直没启动**；
- 🔀 切个号还得反复登出重登，甚至被弹 `Continue with Google`；
- 🔒 市面上同类插件不是要开本地反代、就是干脆**闭源黑盒**，把 OAuth Token 交出去总觉得心里发毛。

**Antigravity Accounts Switcher** 就是为了把这些破事一次性干掉：

```text
  [本机已登录账号] ──自动导入──▶ ┌─────────────────────────────┐
                                 │  🪐 Antigravity Accounts Switcher │──▶ 状态栏常驻 5h / Wk
  [Google OAuth]   ──一键登录──▶ │  Bento 看板 · 隐私脱敏 · 唤醒 │──▶ 一键热切 + 定时唤醒
                                 └─────────────────────────────┘
                                        ▲ 100% 本地直连官方接口
                                        ▼ 零反代 · 零中转 · 源码全公开
```

## ✨ 核心亮点

- **📊 状态栏一眼看清**：底部常驻当前账号 Gemini `5h / Wk` 余量，悬停展开全部账号进度条、颜色预警与精确重置倒计时。
- **🧩 现代 Bento 控制台**：顶部三格概览（当前生效 / 账号总览 / 最近重置）+ 卡片/列表双视图，筛选与排序状态自动持久化，刷新不跳版。
- **🩺 真实异常体检**：同时适配个人 **PRO / FREE** 与企业 **Workspace Team**；自动揪出 `401 / invalid_grant` 停用号（绝不拿旧缓存骗人），遇到 `VALIDATION_REQUIRED` 直接给 **「去验证 ↗」** 按钮一键直达。
- **⚡ 即时唤醒 & 定时唤醒**：内置网络重试的一键唤醒，以及按星期/时刻或固定间隔运行的定时唤醒引擎 + 完整执行日志，睡醒额度计时早已就位。
- **🔀 无缝热切 & 自动导入**：启动自动识别并导入本机已登录的 Antigravity 账号；切号同步本地凭据并可选原地重载后台服务，不用重启窗口。
- **👁️ 一键隐私脱敏**：右上角小眼睛秒级隐藏全部邮箱（`25***b@gm***.com`），录屏、截图、写博客随时放心晒。

## 🛡️ 安全与透明

- **MIT 全量开源**：每一行代码都公开可审计，绝不做“文档开源、插件闭源”的把戏。
- **纯本地存储**：凭据仅存放在 `~/.antigravity-accounts-manager/accounts.json`（`0600` 权限），不上传、不遥测、不走任何第三方反代。

## 🚀 安装

1. **VS Code 插件市场**：在扩展商店搜索 **`Antigravity Accounts Switcher`**（ID：`qianxunslimg.antigravity-accounts-switcher`）。
2. **离线 `.vsix` 安装**：前往 [GitHub Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases) 下载后执行：
   ```bash
   code --install-extension antigravity-accounts-switcher-0.1.0.vsix --force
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

Made with ☕ by [qianxunslimg](https://github.com/qianxunslimg) · [MIT License](LICENSE)

</div>
