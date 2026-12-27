import * as vscode from 'vscode';
import { formatRemainingTime, summarizeAccountQuota } from '../core/quotaSummary';
import { AccountRecord, WindowSummary } from '../core/types';

const STATUS_ICON = '$(dashboard)';

function quotaDot(pct: number): string {
  if (pct >= 50) {
    return '🟢';
  }
  if (pct >= 20) {
    return '🟡';
  }
  return '🔴';
}

function progressBar(pct: number, width: number = 10): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * width);
  return '▰'.repeat(filled) + '▱'.repeat(Math.max(0, width - filled));
}

function formatClockTime(iso?: string): string {
  if (!iso) {
    return '';
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return '';
  }
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatDateTime(unixSec?: number): string {
  if (!unixSec) {
    return '未刷新';
  }
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}/${mo}/${da} ${hh}:${mi}:${ss}`;
}

function escapeMd(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|]/g, '\\$&');
}

function formatWindowLine(label: string, win: WindowSummary, nowMs: number): string {
  const dot = quotaDot(win.percentage);
  const bar = progressBar(win.percentage, 10);
  const rem = win.resetTime ? formatRemainingTime(win.resetTime, nowMs) : '未开始';
  const clock = win.resetTime ? ` (${formatClockTime(win.resetTime)})` : '';
  return `${dot} ${label} ${bar} **${win.percentage}%** ${rem}${clock}`;
}

export function buildStatusBarText(account: AccountRecord | undefined): string {
  if (!account) {
    return `${STATUS_ICON} AGY Accounts`;
  }
  const summary = summarizeAccountQuota(account);
  if (summary.isForbidden) {
    return `${STATUS_ICON} AGY 403受限`;
  }
  const parts: string[] = [];
  if (summary.gemini.fiveHour) {
    parts.push(`5h ${summary.gemini.fiveHour.percentage}%`);
  }
  if (summary.gemini.weekly) {
    parts.push(`Wk ${summary.gemini.weekly.percentage}%`);
  }
  const metrics = parts.length > 0 ? parts.join(' · ') : summary.tierLabel;
  return `${STATUS_ICON} AGY ${metrics}`;
}

export class StatusBarManager {
  private readonly item: vscode.StatusBarItem;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
    this.item.name = 'Antigravity Accounts Switcher Quota';
    this.item.command = 'antigravityAccounts.openDashboard';
    this.context.subscriptions.push(this.item);
  }

  update(accounts: AccountRecord[], currentAccountId?: string, systemEmail?: string): void {
    const active = this.resolveActiveAccount(accounts, currentAccountId, systemEmail);
    const lowThreshold = vscode.workspace
      .getConfiguration('antigravityAccounts')
      .get<number>('lowQuotaWarningThreshold', 20);

    this.item.text = buildStatusBarText(active);

    if (active) {
      const summary = summarizeAccountQuota(active);
      const minPct = Math.min(
        summary.gemini.fiveHour?.percentage ?? 100,
        summary.gemini.weekly?.percentage ?? 100
      );
      if (summary.isForbidden) {
        this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
      } else if (lowThreshold > 0 && minPct <= lowThreshold) {
        this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      } else {
        this.item.backgroundColor = undefined;
      }
    } else {
      this.item.backgroundColor = undefined;
    }

    this.item.tooltip = this.buildTooltip(accounts, active);
    this.item.show();
  }

  private resolveActiveAccount(
    accounts: AccountRecord[],
    currentAccountId?: string,
    systemEmail?: string
  ): AccountRecord | undefined {
    if (systemEmail) {
      const bySystem = accounts.find((a) => a.email.toLowerCase() === systemEmail.toLowerCase());
      if (bySystem) {
        return bySystem;
      }
    }
    if (currentAccountId) {
      const byId = accounts.find((a) => a.id === currentAccountId);
      if (byId) {
        return byId;
      }
    }
    return accounts[0];
  }

  private buildTooltip(accounts: AccountRecord[], active: AccountRecord | undefined): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = true;
    const nowMs = Date.now();

    md.appendMarkdown(`**Antigravity Accounts Switcher · 配额总览**\n\n`);

    if (accounts.length === 0) {
      md.appendMarkdown(`暂无账号。点击打开面板，可一键导入 \`~/.antigravity_tools\` 或通过 Google OAuth 登录。\n`);
      return md;
    }

    // Active account first, then non-forbidden accounts sorted by highest remaining quota, forbidden last
    const ordered = [...accounts].sort((a, b) => {
      if (a.id === active?.id) {
        return -1;
      }
      if (b.id === active?.id) {
        return 1;
      }
      const sa = summarizeAccountQuota(a, nowMs);
      const sb = summarizeAccountQuota(b, nowMs);
      if (sa.isForbidden !== sb.isForbidden) {
        return sa.isForbidden ? 1 : -1;
      }
      return sb.gemini.effectivePercentage - sa.gemini.effectivePercentage;
    });

    ordered.forEach((acc, idx) => {
      if (idx > 0) {
        md.appendMarkdown(`\n---\n\n`);
      }
      const summary = summarizeAccountQuota(acc, nowMs);
      const isCurrent = acc.id === active?.id;
      const tags = [isCurrent ? '当前' : '', summary.tierLabel, summary.hasDualChannel ? '双通道' : '']
        .filter(Boolean)
        .join(' · ');

      md.appendMarkdown(`**${escapeMd(acc.email)}**  \`${tags}\`\n\n`);

      if (summary.isForbidden) {
        md.appendMarkdown(`🔴 账号受限 (${escapeMd(summary.forbiddenReason || '403')})\n\n`);
      } else {
        const lines: string[] = [];
        if (summary.gemini.fiveHour) {
          lines.push(formatWindowLine('🟦 Gemini 5H', summary.gemini.fiveHour, nowMs));
        }
        if (summary.gemini.weekly) {
          lines.push(formatWindowLine('🟪 Gemini 周', summary.gemini.weekly, nowMs));
        }
        if (summary.claude.available) {
          if (summary.claude.fiveHour) {
            lines.push(formatWindowLine('🟦 Claude 5H', summary.claude.fiveHour, nowMs));
          }
          if (summary.claude.weekly) {
            lines.push(formatWindowLine('🟪 Claude 周', summary.claude.weekly, nowMs));
          }
        }
        if (lines.length === 0) {
          lines.push('⚪ 暂无分组配额数据（请点击刷新）');
        }
        md.appendMarkdown(lines.join('  \n') + '\n\n');
      }

      md.appendMarkdown(`最后刷新: ${formatDateTime(summary.lastUpdated)}\n`);
    });

    md.appendMarkdown(`\n---\n点击打开配额面板`);
    return md;
  }
}
