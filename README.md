# Antigravity Accounts Manager

A clean, modern VS Code extension for managing multiple Antigravity accounts, monitoring real-time 5-hour and weekly quotas (Personal Pro & Workspace Team), switching accounts seamlessly, and scheduling automatic quota wakeups.

## Features

- **Status Bar Quota Overview**: Live Gemini `5h / Wk` metrics in the status bar with a multi-account hover card showing color indicators, progress bars, and reset countdowns.
- **Clean Bento Dashboard**: Compact 3-tile overview (active account, account health breakdown, next reset) paired with a responsive card/list view, persistent filter/sort controls, and one-click privacy masking (email obfuscation).
- **Personal Pro, Free & Workspace Team Support**: Accurate 5-hour and weekly quota tracking, automatic detection of disabled/revoked (`401` / `invalid_grant`) accounts, and one-click Google verification links for `VALIDATION_REQUIRED` accounts.
- **One-Click & Scheduled Wakeup**: Wake up accounts immediately with automatic retry, or configure calendar / fixed-interval wakeup schedules for selected accounts with run history.
- **Seamless Account Switch & Auto-Import**: Automatically detects and imports the currently signed-in Antigravity account on launch, supports direct Google OAuth login, and switches local credentials with optional background service reload.

## Repository

https://github.com/qianxunslimg/antigravity-accounts-manager

## Development

```bash
npm install
npm run compile
npm test
npm run package
code --install-extension antigravity-accounts-manager-0.1.0.vsix --force
```
