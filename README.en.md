<div align="center">

<img src="media/icon.png" width="96" height="96" alt="Antigravity Accounts Switcher" />

# Antigravity Accounts Switcher

**Manage multiple Antigravity accounts in VS Code — live quota tracking, seamless switching, and scheduled wakeups.**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=flat-square)](LICENSE)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.96-007ACC?style=flat-square)](https://code.visualstudio.com/)
[![GitHub](https://img.shields.io/badge/GitHub-qianxunslimg-181717?style=flat-square&logo=github)](https://github.com/qianxunslimg/antigravity-accounts-switcher)

[简体中文](README.md) · **English** · [Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases)

</div>

---

## 📸 Screenshots

<p align="center">
  <img src="media/preview-dashboard.png" alt="Antigravity Accounts Switcher Dashboard Preview" width="100%" />
</p>

<details>
<summary>Expand to preview Scheduled Wakeup panel</summary>

<p align="center">
  <img src="media/preview-wakeup.png" alt="Antigravity Accounts Switcher Scheduled Wakeup Panel" width="100%" />
</p>

</details>

## ✨ Features

- **📊 Live Status Bar Metrics**: Displays active Gemini `5h / Wk` remaining quotas in the status bar with a multi-account hover card, low-quota highlights, and reset countdowns.
- **🧩 Clean Bento Dashboard**: 3-tile overview (Active Account · Account Breakdown · Next Reset) paired with Grid/List views and persistent filter & sort preferences.
- **🎯 Full Plan & Status Support**: Works with **Personal Pro / Free** and **Workspace Team** accounts; detects `401 / invalid_grant` auth errors and provides a one-click **Verify ↗** shortcut for `VALIDATION_REQUIRED`.
- **⚡ Instant & Scheduled Wakeup**: One-click wakeup with automatic retry, plus calendar and fixed-interval wakeup schedules with execution history.
- **🔀 Auto-Import & Seamless Switching**: Supports Linux and Windows; automatically imports your currently signed-in local Antigravity account on startup, supports direct Google OAuth sign-in, and syncs OS credentials (Linux Keyring / Windows Credential Manager) plus local files with optional background service hot-reload.
- **👁️ Privacy Mask**: One-click eye toggle masks email addresses (`25***b@gm***.com`) across the dashboard and logs for clean screen sharing.

## 🛡️ Privacy & Local-First

- **MIT Open Source** — fully auditable codebase.
- **Local Storage Only** — credentials and settings stay strictly on your machine (`~/.antigravity-accounts-manager/accounts.json`, mode `0600`), talking directly to official endpoints with zero telemetry.

## 🚀 Installation

1. **VS Code Marketplace**: Search for **`Antigravity Accounts Switcher`** (`qianxunslimg.antigravity-accounts-switcher`).
2. **Install from `.vsix`**: Download from [GitHub Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases) and run:
   ```bash
   code --install-extension antigravity-accounts-switcher-0.1.1.vsix --force
   ```

## 🛠️ Development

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
