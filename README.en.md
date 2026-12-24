<div align="center">

<img src="media/icon.png" width="104" height="104" alt="Antigravity Accounts Switcher" />

# 🪐 Antigravity Accounts Switcher

**Keep all your Antigravity quotas floating in plain sight — open source, zero proxy, ready out of the box.**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=flat-square)](LICENSE)
[![Open Source](https://img.shields.io/badge/Source-100%25%20Open-38bdf8?style=flat-square)](https://github.com/qianxunslimg/antigravity-accounts-switcher)
[![Zero Proxy](https://img.shields.io/badge/Network-Direct%20Only-a78bfa?style=flat-square)](#security--transparency)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.96-007ACC?style=flat-square)](https://code.visualstudio.com/)

[简体中文](README.md) · **English** · [Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases)

</div>

---

## Why Antigravity Accounts Switcher?

Juggling multiple Antigravity accounts (Personal Pro, Free, Workspace Team) shouldn't feel like a chore — and you shouldn't have to trust a closed-source black box or run a sketchy local proxy just to check your quotas.

```text
  [Local Signed-In Account] ──auto-import──▶ ┌─────────────────────────────┐
                                             │  🪐 Antigravity Accounts Switcher │──▶ Live Status Bar 5h / Wk
  [Google OAuth]            ──1-click add──▶ │  Bento UI · Privacy · Wakeup│──▶ Hot-Switch + Schedules
                                             └─────────────────────────────┘
                                                   ▲ Direct Official APIs
                                                   ▼ Zero Proxy · 100% Auditable
```

## ✨ Highlights

- **📊 Live Status Bar**: Shows active Gemini `5h / Wk` quota right in the status bar, with a rich multi-account hover card, color warnings, and reset countdowns.
- **🧩 Sleek Bento Dashboard**: 3-tile overview (Active Account · Account Breakdown · Next Reset), Grid/List views, persistent filter & sort state, and zero visual clutter.
- **🩺 Real Health Checks**: Supports **Pro / Free / Workspace Team**, accurately flags `401 / invalid_grant` revoked accounts instead of showing stale bars, and surfaces a one-click **Verify ↗** button for `VALIDATION_REQUIRED`.
- **⚡ Instant & Scheduled Wakeup**: One-click wakeup with automatic retry, plus calendar & fixed-interval wakeup schedules with full execution history.
- **🔀 Auto-Import & Seamless Switch**: Automatically imports your active local Antigravity account on launch, supports direct Google OAuth login, and hot-reloads background services on switch.
- **👁️ Privacy Mask**: One-click eye toggle masks all email addresses (`25***b@gm***.com`) across the dashboard and logs for safe screen sharing.

## 🛡️ Security & Transparency

- **100% MIT Open Source** — every single line of code is publicly auditable, never a docs-only closed-source trap.
- **Local-First Storage** — credentials live strictly on your machine (`~/.antigravity-accounts-manager/accounts.json`, mode `0600`), with zero proxy and zero telemetry.

## 🚀 Installation

1. **VS Code Marketplace**: Search for **`Antigravity Accounts Switcher`** (`qianxunslimg.antigravity-accounts-switcher`).
2. **Offline `.vsix`**: Download from [GitHub Releases](https://github.com/qianxunslimg/antigravity-accounts-switcher/releases) and run:
   ```bash
   code --install-extension antigravity-accounts-switcher-0.1.0.vsix --force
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

Made with ☕ by [qianxunslimg](https://github.com/qianxunslimg) · [MIT License](LICENSE)

</div>
