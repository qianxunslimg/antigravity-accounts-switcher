import * as vscode from 'vscode';
import { summarizeAccountQuota } from './core/quotaSummary';
import { AccountRecord } from './core/types';
import { WakeupTaskInput } from './core/wakeupTypes';
import { AccountStore } from './storage/accountStore';
import { createInteractiveOAuthSession } from './services/oauthService';
import { refreshAccountQuota } from './services/quotaService';
import { detectActiveSystemEmail, readActiveSystemAccount, switchActiveAccount } from './services/switchService';
import { warmUpIdlePoolsForAccount } from './services/warmupService';
import { WakeupService } from './services/wakeupService';
import { StatusBarManager } from './ui/statusBar';
import { GITHUB_REPO_URL, renderDashboardHtml } from './ui/dashboardHtml';

class AntigravityWorkbench implements vscode.Disposable {
  private readonly store = new AccountStore();
  private readonly wakeupService: WakeupService;
  private readonly statusBar: StatusBarManager;
  private dashboardPanel?: vscode.WebviewPanel;
  private autoRefreshTimer?: NodeJS.Timeout;
  private busyMessage?: string;
  private systemEmail?: string;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.statusBar = new StatusBarManager(context);
    this.wakeupService = new WakeupService(this.store, () => this.renderAll());
  }

  async activate(): Promise<void> {
    this.disposables.push(
      vscode.commands.registerCommand('antigravityAccounts.openDashboard', () => this.openDashboard()),
      vscode.commands.registerCommand('antigravityAccounts.refreshAll', () => this.refreshAllAccounts(true)),
      vscode.commands.registerCommand('antigravityAccounts.quickSwitch', () => this.quickSwitch()),
      vscode.commands.registerCommand('antigravityAccounts.importFromTools', () => this.importFromTools(true)),
      vscode.commands.registerCommand('antigravityAccounts.importCurrentAccount', () =>
        this.importCurrentSystemAccount(true)
      ),
      vscode.commands.registerCommand('antigravityAccounts.addOAuthAccount', () => this.addOAuthAccount()),
      vscode.commands.registerCommand('antigravityAccounts.warmupAll', () => this.warmUpAllAccounts(true)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('antigravityAccounts')) {
          this.restartAutoRefreshTimer();
          this.renderAll();
        }
      })
    );

    // Automatically import the currently logged-in Antigravity account if not already tracked
    await this.importCurrentSystemAccount(false).catch(() => {});

    await this.syncActiveAccountFromSystem();
    this.renderAll();
    this.restartAutoRefreshTimer();
    this.wakeupService.start();

    if (this.store.listAccounts().length > 0) {
      void this.refreshAllAccounts(false);
    }
  }

  private async syncActiveAccountFromSystem(): Promise<void> {
    const detected = await detectActiveSystemEmail().catch(() => undefined);
    this.systemEmail = detected;
    if (detected) {
      const matched = this.store.getAccountByEmail(detected);
      if (matched) {
        const current = this.store.load().currentAccountId;
        if (current !== matched.id) {
          this.store.setCurrentAccountId(matched.id);
        }
      }
    }
  }

  private resolveSingleActiveAccount(accounts: AccountRecord[], storedCurrentId?: string): {
    account?: AccountRecord;
    sourceLabel: string;
  } {
    if (this.systemEmail) {
      const bySystem = accounts.find((a) => a.email.toLowerCase() === this.systemEmail!.toLowerCase());
      if (bySystem) {
        return { account: bySystem, sourceLabel: '系统 Keyring / 本地凭据' };
      }
    }
    if (storedCurrentId) {
      const byId = accounts.find((a) => a.id === storedCurrentId);
      if (byId) {
        return { account: byId, sourceLabel: '上次切换记录' };
      }
    }
    return { account: undefined, sourceLabel: '未检测到生效账号' };
  }

  openDashboard(): void {
    if (this.dashboardPanel) {
      this.dashboardPanel.reveal(vscode.ViewColumn.One);
      void this.syncActiveAccountFromSystem().then(() => this.renderAll());
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'antigravityAccounts.dashboard',
      'Antigravity Accounts Switcher',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'icon.png');
    this.dashboardPanel = panel;
    panel.webview.onDidReceiveMessage((msg) => void this.handleWebviewMessage(msg), undefined, this.disposables);
    panel.onDidDispose(() => {
      if (this.dashboardPanel === panel) {
        this.dashboardPanel = undefined;
      }
    });
    void this.syncActiveAccountFromSystem().then(() => this.renderAll());
  }

  private async handleWebviewMessage(msg: {
    type?: string;
    id?: string;
    url?: string;
    enabled?: boolean;
    task?: WakeupTaskInput;
    settings?: {
      autoRefreshMinutes: number;
      lowQuotaWarningThreshold: number;
      hotSwitchLanguageServer: boolean;
    };
  }): Promise<void> {
    switch (msg.type) {
      case 'refreshAll':
        await this.refreshAllAccounts(true);
        break;
      case 'refresh':
        if (msg.id) {
          await this.refreshSingleAccount(msg.id);
        }
        break;
      case 'switch':
        if (msg.id) {
          await this.switchToAccount(msg.id);
        }
        break;
      case 'warmup':
        if (msg.id) {
          await this.warmUpSingleAccount(msg.id);
        }
        break;
      case 'warmupAll':
        await this.warmUpAllAccounts(true);
        break;
      case 'importTools':
        await this.importFromTools(true);
        break;
      case 'importCurrent':
        await this.importCurrentSystemAccount(true);
        break;
      case 'addOAuth':
        await this.addOAuthAccount();
        break;
      case 'remove':
        if (msg.id) {
          await this.removeAccount(msg.id);
        }
        break;
      case 'openDashboard':
        this.openDashboard();
        break;
      case 'openGithub':
        await vscode.env.openExternal(vscode.Uri.parse(GITHUB_REPO_URL));
        break;
      case 'openUrl':
        if (msg.url && /^https:\/\//i.test(msg.url)) {
          await vscode.env.openExternal(vscode.Uri.parse(msg.url, true));
        }
        break;
      case 'saveSettings':
        if (msg.settings) {
          const cfg = vscode.workspace.getConfiguration('antigravityAccounts');
          await cfg.update('autoRefreshMinutes', msg.settings.autoRefreshMinutes, vscode.ConfigurationTarget.Global);
          await cfg.update('lowQuotaWarningThreshold', msg.settings.lowQuotaWarningThreshold, vscode.ConfigurationTarget.Global);
          await cfg.update('hotSwitchLanguageServer', msg.settings.hotSwitchLanguageServer, vscode.ConfigurationTarget.Global);
          this.restartAutoRefreshTimer();
          this.renderAll();
          void vscode.window.showInformationMessage('设置已保存。');
        }
        break;
      case 'wakeupToggleGlobal':
        this.wakeupService.setGlobalEnabled(Boolean(msg.enabled));
        break;
      case 'wakeupSaveTask':
        if (msg.task) {
          try {
            const saved = this.wakeupService.saveTask(msg.task);
            if (!this.wakeupService.load().enabled) {
              this.wakeupService.setGlobalEnabled(true);
            }
            void vscode.window.showInformationMessage(`定时唤醒任务「${saved.name}」已保存。`);
          } catch (err) {
            void vscode.window.showErrorMessage(`保存任务失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        break;
      case 'wakeupToggleTask':
        if (msg.id) {
          this.wakeupService.toggleTask(msg.id, Boolean(msg.enabled));
        }
        break;
      case 'wakeupDeleteTask':
        if (msg.id) {
          this.wakeupService.removeTask(msg.id);
        }
        break;
      case 'wakeupClearHistory':
        this.wakeupService.clearHistory();
        break;
      case 'wakeupRunTask':
        if (msg.id) {
          this.setBusy('正在执行唤醒任务…');
          try {
            const run = await this.wakeupService.runTaskNow(msg.id);
            const ok = run.results.filter((r) => r.status === 'success').length;
            const fail = run.results.filter((r) => r.status === 'failed').length;
            void vscode.window.showInformationMessage(
              `任务「${run.taskName}」执行完毕：成功 ${ok}，失败 ${fail}。`
            );
          } catch (err) {
            void vscode.window.showErrorMessage(`执行失败: ${err instanceof Error ? err.message : String(err)}`);
          } finally {
            this.setBusy(undefined);
          }
        }
        break;
    }
  }

  private setBusy(message?: string): void {
    this.busyMessage = message;
    this.renderAll();
  }

  private renderAll(): void {
    const data = this.store.load();
    const cfg = vscode.workspace.getConfiguration('antigravityAccounts');
    const settings = {
      autoRefreshMinutes: cfg.get<number>('autoRefreshMinutes', 5),
      lowQuotaWarningThreshold: cfg.get<number>('lowQuotaWarningThreshold', 20),
      hotSwitchLanguageServer: cfg.get<boolean>('hotSwitchLanguageServer', true),
    };
    const wakeup = this.wakeupService.load();
    const { account: activeAcc, sourceLabel } = this.resolveSingleActiveAccount(data.accounts, data.currentAccountId);

    this.statusBar.update(data.accounts, activeAcc?.id, activeAcc?.email);

    if (this.dashboardPanel) {
      this.dashboardPanel.webview.html = renderDashboardHtml({
        accounts: data.accounts,
        activeAccountId: activeAcc?.id,
        activeSourceLabel: sourceLabel,
        busyMessage: this.busyMessage,
        settings,
        wakeup,
      });
    }
  }

  private restartAutoRefreshTimer(): void {
    if (this.autoRefreshTimer) {
      clearInterval(this.autoRefreshTimer);
      this.autoRefreshTimer = undefined;
    }
    const minutes = vscode.workspace
      .getConfiguration('antigravityAccounts')
      .get<number>('autoRefreshMinutes', 5);
    if (minutes > 0) {
      this.autoRefreshTimer = setInterval(() => {
        void this.refreshAllAccounts(false);
      }, minutes * 60 * 1000);
    }
  }

  async importCurrentSystemAccount(interactive: boolean): Promise<void> {
    try {
      const found = await readActiveSystemAccount();
      if (!found) {
        if (interactive) {
          void vscode.window.showWarningMessage(
            '未检测到本机已登录的 Antigravity 账号，请先在 Antigravity 登录或使用 Google OAuth 添加。'
          );
        }
        return;
      }

      const existing = this.store.getAccountByEmail(found.email);
      if (!interactive && existing) {
        return;
      }

      const record: AccountRecord = {
        id: existing?.id || '',
        email: found.email,
        name: existing?.name,
        token: {
          ...found.token,
          project_id: existing?.token.project_id,
          channel_tokens: existing?.token.channel_tokens,
        },
        quota: existing?.quota,
      };
      const saved = this.store.upsertAccount(record);
      this.systemEmail = saved.email;
      this.store.setCurrentAccountId(saved.id);
      this.renderAll();

      if (interactive) {
        await this.refreshSingleAccount(saved.id);
        void vscode.window.showInformationMessage(
          existing
            ? `已同步当前 Antigravity 账号凭据：${saved.email}`
            : `已导入当前 Antigravity 账号：${saved.email}`
        );
      }
    } catch (err) {
      if (interactive) {
        void vscode.window.showErrorMessage(
          `导入当前账号失败: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  async importFromTools(interactive: boolean): Promise<void> {
    const dir = vscode.workspace
      .getConfiguration('antigravityAccounts')
      .get<string>('toolsImportDir', '~/.antigravity_tools');
    try {
      const res = this.store.importFromAntigravityTools(dir);
      await this.syncActiveAccountFromSystem();
      this.renderAll();
      if (interactive) {
        void vscode.window.showInformationMessage(
          `导入完成：新增 ${res.imported} 个，更新 ${res.updated} 个（跳过 ${res.skipped} 个）。`
        );
      }
    } catch (err) {
      if (interactive) {
        void vscode.window.showErrorMessage(`导入失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async addOAuthAccount(): Promise<void> {
    let session;
    try {
      session = await createInteractiveOAuthSession('antigravity_enterprise');
    } catch (err) {
      void vscode.window.showErrorMessage(`启动本地 OAuth 回调失败: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    this.setBusy('正在浏览器中等待 Google OAuth 授权回调…');
    try {
      // Open external browser + copy fallback link to clipboard if user prefers another browser
      const opened = await vscode.env.openExternal(vscode.Uri.parse(session.authUrl, true));
      if (!opened) {
        await vscode.env.clipboard.writeText(session.authUrl);
        void vscode.window.showWarningMessage('未能自动唤起浏览器，授权链接已复制到剪贴板，请手动粘贴到浏览器打开。');
      }

      // Also offer a non-blocking helper toast for copying URL or pasting callback URL manually
      void vscode.window
        .showInformationMessage(
          '请在浏览器完成 Google 授权（完成后自动保存）。若浏览器未跳转回本地，可手动复制回调地址粘贴。',
          '复制授权链接',
          '粘贴回调链接',
          '取消'
        )
        .then(async (choice) => {
          if (!session) {
            return;
          }
          if (choice === '复制授权链接') {
            await vscode.env.clipboard.writeText(session.authUrl);
            void vscode.window.showInformationMessage('授权链接已复制到剪贴板。');
          } else if (choice === '粘贴回调链接') {
            const pasted = await vscode.window.showInputBox({
              title: '粘贴浏览器回调链接或 code',
              prompt: '将授权完成后浏览器地址栏中的 http://127.0.0.1:.../oauth-callback?code=... 完整粘贴到此处',
              ignoreFocusOut: true,
            });
            if (pasted) {
              try {
                await session.completeWithManualCallback(pasted);
              } catch (err) {
                void vscode.window.showErrorMessage(`解析回调失败: ${err instanceof Error ? err.message : String(err)}`);
              }
            }
          } else if (choice === '取消') {
            session.cancel();
          }
        });

      const res = await session.waitForResult();

      const existing = this.store.getAccountByEmail(res.email);
      const record: AccountRecord = {
        id: existing?.id || '',
        email: res.email,
        name: res.name || existing?.name,
        token: {
          ...res.token,
          channel_tokens: existing?.token.channel_tokens,
        },
        quota: existing?.quota,
      };

      const saved = this.store.upsertAccount(record);
      this.setBusy(`已添加 ${saved.email}，正在拉取配额…`);
      await this.refreshSingleAccount(saved.id);
      void vscode.window.showInformationMessage(`已添加/更新账号：${saved.email}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('已取消')) {
        void vscode.window.showErrorMessage(`OAuth 登录失败: ${msg}`);
      }
    } finally {
      this.setBusy(undefined);
    }
  }

  async refreshSingleAccount(id: string): Promise<void> {
    const acc = this.store.getAccount(id);
    if (!acc) {
      return;
    }
    this.setBusy(`正在刷新 ${acc.email} 的配额…`);
    try {
      const { updatedAccount } = await refreshAccountQuota(acc);
      this.store.upsertAccount(updatedAccount);
      await this.syncActiveAccountFromSystem();
    } catch (err) {
      void vscode.window.showErrorMessage(
        `刷新 ${acc.email} 失败: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      this.setBusy(undefined);
    }
  }

  async refreshAllAccounts(interactive: boolean): Promise<void> {
    const accounts = this.store.listAccounts();
    if (accounts.length === 0) {
      if (interactive) {
        void vscode.window.showInformationMessage('暂无可刷新的账号，请先导入或添加。');
      }
      return;
    }

    if (interactive) {
      this.setBusy(`正在刷新 ${accounts.length} 个账号的配额…`);
    }

    let okCount = 0;
    let abnormalCount = 0;
    let failCount = 0;
    await Promise.all(
      accounts.map(async (acc) => {
        try {
          const { updatedAccount } = await refreshAccountQuota(acc);
          this.store.upsertAccount(updatedAccount);
          if (updatedAccount.quota?.is_forbidden) {
            abnormalCount++;
          } else {
            okCount++;
          }
        } catch {
          failCount++;
        }
      })
    );

    await this.syncActiveAccountFromSystem();
    this.setBusy(undefined);

    if (interactive) {
      const parts = [`正常 ${okCount} 个`];
      if (abnormalCount > 0) {
        parts.push(`异常 ${abnormalCount} 个`);
      }
      if (failCount > 0) {
        parts.push(`网络失败 ${failCount} 个`);
      }
      void vscode.window.showInformationMessage(`配额刷新完成：${parts.join('，')}。`);
    }
  }

  async switchToAccount(id: string): Promise<void> {
    const acc = this.store.getAccount(id);
    if (!acc) {
      return;
    }
    const reloadLs = vscode.workspace
      .getConfiguration('antigravityAccounts')
      .get<boolean>('hotSwitchLanguageServer', true);

    this.setBusy(`正在切换到 ${acc.email}…`);
    try {
      const { result, updatedAccount } = await switchActiveAccount(acc, {
        hotSwitchLanguageServer: reloadLs,
      });
      this.store.upsertAccount(updatedAccount);
      this.store.setCurrentAccountId(updatedAccount.id);
      this.systemEmail = updatedAccount.email;

      const tip =
        result.restartedProcesses > 0
          ? `已自动重载 ${result.restartedProcesses} 个后台服务进程`
          : '凭据已同步';
      void vscode.window.showInformationMessage(`已切换账号 → ${result.email}（${tip}）`);
      if (result.warnings.length > 0) {
        void vscode.window.showWarningMessage(result.warnings.join('；'));
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`切号失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.setBusy(undefined);
    }
  }

  async quickSwitch(): Promise<void> {
    await this.syncActiveAccountFromSystem();
    const data = this.store.load();
    const { account: activeAcc } = this.resolveSingleActiveAccount(data.accounts, data.currentAccountId);
    if (data.accounts.length === 0) {
      void vscode.window.showInformationMessage('暂无账号，请先导入或添加。');
      return;
    }
    const items = data.accounts.map((acc) => {
      const s = summarizeAccountQuota(acc);
      const isCur = acc.id === activeAcc?.id;
      const g5 = s.gemini.fiveHour ? `G5h ${s.gemini.fiveHour.percentage}%` : '';
      const gw = s.gemini.weekly ? `GWk ${s.gemini.weekly.percentage}%` : '';
      const c5 = s.claude.fiveHour ? `C5h ${s.claude.fiveHour.percentage}%` : '';
      return {
        label: `${isCur ? '$(check) ' : ''}${acc.email}`,
        description: `${s.tierLabel} · ${[g5, gw, c5].filter(Boolean).join(' / ') || (s.isForbidden ? '异常' : '无数据')}`,
        id: acc.id,
      };
    });
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: '选择要切换的 Antigravity 账号',
    });
    if (picked) {
      await this.switchToAccount(picked.id);
    }
  }

  async warmUpSingleAccount(id: string): Promise<void> {
    const acc = this.store.getAccount(id);
    if (!acc) {
      return;
    }
    this.setBusy(`正在唤醒 ${acc.email}…`);
    try {
      const { results, updatedAccount } = await warmUpIdlePoolsForAccount(acc, {
        pools: ['gemini', 'claude'],
        force: true,
      });
      this.store.upsertAccount(updatedAccount);

      const okList = results.filter((r) => r.success).map((r) => `${r.pool}(${r.model})`);
      const failList = results.filter((r) => !r.success && !r.skipped).map((r) => `${r.pool}: ${r.reason}`);

      if (okList.length > 0) {
        const refreshed = await refreshAccountQuota(updatedAccount).catch(() => undefined);
        if (refreshed) {
          this.store.upsertAccount(refreshed.updatedAccount);
        }
        void vscode.window.showInformationMessage(`唤醒成功 (${acc.email})：${okList.join(', ')}`);
      } else if (failList.length > 0) {
        void vscode.window.showWarningMessage(`唤醒失败 (${acc.email})：${failList.join('；')}`);
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`唤醒异常: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.setBusy(undefined);
    }
  }

  async warmUpAllAccounts(interactive: boolean): Promise<void> {
    const targets = this.store.listAccounts().filter((acc) => !summarizeAccountQuota(acc).isForbidden);
    if (targets.length === 0) {
      if (interactive) {
        void vscode.window.showInformationMessage('暂无可唤醒的正常账号。');
      }
      return;
    }

    if (interactive) {
      this.setBusy(`正在一键唤醒 ${targets.length} 个账号…`);
    }

    let okCount = 0;
    let failCount = 0;
    for (const acc of targets) {
      try {
        const { results, updatedAccount } = await warmUpIdlePoolsForAccount(acc, {
          pools: ['gemini', 'claude'],
          force: true,
        });
        this.store.upsertAccount(updatedAccount);
        if (results.some((r) => r.success)) {
          okCount++;
          const refreshed = await refreshAccountQuota(updatedAccount).catch(() => undefined);
          if (refreshed) {
            this.store.upsertAccount(refreshed.updatedAccount);
          }
        } else if (results.some((r) => !r.skipped && !r.success)) {
          failCount++;
        }
      } catch {
        failCount++;
      }
    }

    this.setBusy(undefined);
    if (interactive) {
      void vscode.window.showInformationMessage(`一键唤醒完成：成功 ${okCount} 个账号，失败 ${failCount} 个。`);
    }
  }

  async removeAccount(id: string): Promise<void> {
    const acc = this.store.getAccount(id);
    if (!acc) {
      return;
    }
    const confirm = await vscode.window.showWarningMessage(
      `确认从列表中移除 ${acc.email}？（不会影响账号本身）`,
      { modal: true },
      '移除'
    );
    if (confirm === '移除') {
      this.store.removeAccount(id);
      this.renderAll();
    }
  }

  dispose(): void {
    this.wakeupService.stop();
    if (this.autoRefreshTimer) {
      clearInterval(this.autoRefreshTimer);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

let workbench: AntigravityWorkbench | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  workbench = new AntigravityWorkbench(context);
  context.subscriptions.push(workbench);
  await workbench.activate();
}

export function deactivate(): void {
  workbench?.dispose();
  workbench = undefined;
}
