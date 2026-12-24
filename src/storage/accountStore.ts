import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { AccountRecord, AccountsStoreData } from '../core/types';

function expandHome(inputPath: string): string {
  if (inputPath.startsWith('~/') || inputPath === '~') {
    return path.join(os.homedir(), inputPath.slice(1));
  }
  return inputPath;
}

export class AccountStore {
  private readonly storeDir: string;
  private readonly storeFile: string;

  constructor(customDir?: string) {
    this.storeDir = customDir || path.join(os.homedir(), '.antigravity-accounts-manager');
    this.storeFile = path.join(this.storeDir, 'accounts.json');
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.storeDir)) {
      fs.mkdirSync(this.storeDir, { recursive: true, mode: 0o700 });
    }
  }

  load(): AccountsStoreData {
    this.ensureDir();
    if (!fs.existsSync(this.storeFile)) {
      return { version: 1, accounts: [] };
    }
    try {
      const raw = fs.readFileSync(this.storeFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AccountsStoreData>;
      return {
        version: 1,
        currentAccountId: parsed.currentAccountId,
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      };
    } catch {
      return { version: 1, accounts: [] };
    }
  }

  save(data: AccountsStoreData): void {
    this.ensureDir();
    const tmpFile = `${this.storeFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, this.storeFile);
  }

  listAccounts(): AccountRecord[] {
    return this.load().accounts;
  }

  getAccount(id: string): AccountRecord | undefined {
    return this.load().accounts.find((a) => a.id === id);
  }

  getAccountByEmail(email: string): AccountRecord | undefined {
    const lower = email.trim().toLowerCase();
    return this.load().accounts.find((a) => a.email.trim().toLowerCase() === lower);
  }

  upsertAccount(account: AccountRecord): AccountRecord {
    const data = this.load();
    const lowerEmail = account.email.trim().toLowerCase();
    const idx = data.accounts.findIndex(
      (a) => a.id === account.id || a.email.trim().toLowerCase() === lowerEmail
    );
    if (idx >= 0) {
      const existing = data.accounts[idx];
      const merged: AccountRecord = {
        ...existing,
        ...account,
        id: existing.id,
        token: {
          ...existing.token,
          ...account.token,
          channel_tokens: {
            ...(existing.token.channel_tokens || {}),
            ...(account.token.channel_tokens || {}),
          },
        },
        last_warmup_at: {
          ...(existing.last_warmup_at || {}),
          ...(account.last_warmup_at || {}),
        },
      };
      data.accounts[idx] = merged;
      this.save(data);
      return merged;
    }
    const created: AccountRecord = {
      ...account,
      id: account.id || crypto.randomUUID(),
      created_at: account.created_at || Math.floor(Date.now() / 1000),
    };
    data.accounts.push(created);
    this.save(data);
    return created;
  }

  removeAccount(id: string): boolean {
    const data = this.load();
    const before = data.accounts.length;
    data.accounts = data.accounts.filter((a) => a.id !== id);
    if (data.currentAccountId === id) {
      data.currentAccountId = data.accounts[0]?.id;
    }
    if (data.accounts.length !== before) {
      this.save(data);
      return true;
    }
    return false;
  }

  setCurrentAccountId(id: string | undefined): void {
    const data = this.load();
    data.currentAccountId = id;
    if (id) {
      const target = data.accounts.find((a) => a.id === id);
      if (target) {
        target.last_used = Math.floor(Date.now() / 1000);
      }
    }
    this.save(data);
  }

  /**
   * Non-destructively import existing accounts from ~/.antigravity_tools/accounts/*.json
   * (read-only against ~/.antigravity_tools, never mutates Antigravity Tools files).
   */
  importFromAntigravityTools(toolsDirConfig: string = '~/.antigravity_tools'): {
    imported: number;
    updated: number;
    skipped: number;
    currentEmail?: string;
  } {
    const baseDir = expandHome(toolsDirConfig);
    const accountsDir = path.join(baseDir, 'accounts');
    if (!fs.existsSync(accountsDir)) {
      throw new Error(`未找到目录：${accountsDir}`);
    }

    let toolsCurrentId: string | undefined;
    const indexPath = path.join(baseDir, 'accounts.json');
    if (fs.existsSync(indexPath)) {
      try {
        const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
          current_account_id?: string;
          current_classic_account_id?: string;
        };
        toolsCurrentId = idx.current_classic_account_id || idx.current_account_id;
      } catch {
        // ignore malformed index
      }
    }

    const files = fs.readdirSync(accountsDir).filter((f) => f.endsWith('.json'));
    const existingEmails = new Set(this.listAccounts().map((a) => a.email.trim().toLowerCase()));
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    let currentEmail: string | undefined;

    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(accountsDir, file), 'utf8')) as Record<string, unknown>;
        const email = typeof raw.email === 'string' ? raw.email.trim() : '';
        const token = raw.token as AccountRecord['token'] | undefined;
        if (!email || !token || !token.refresh_token) {
          skipped++;
          continue;
        }
        const id = typeof raw.id === 'string' ? raw.id : crypto.randomUUID();
        const quota = raw.quota as AccountRecord['quota'] | undefined;
        const record: AccountRecord = {
          id,
          email,
          name: typeof raw.name === 'string' ? raw.name : undefined,
          disabled: Boolean(raw.disabled),
          created_at: typeof raw.created_at === 'number' ? raw.created_at : undefined,
          last_used: typeof raw.last_used === 'number' ? raw.last_used : undefined,
          token: {
            access_token: token.access_token || '',
            refresh_token: token.refresh_token,
            expires_in: token.expires_in || 3599,
            expiry_timestamp:
              token.expiry_timestamp > 10_000_000_000
                ? Math.floor(token.expiry_timestamp / 1000)
                : token.expiry_timestamp || 0,
            token_type: token.token_type || 'Bearer',
            email,
            project_id: token.project_id ?? null,
            oauth_client_key: token.oauth_client_key || 'antigravity_enterprise',
            is_gcp_tos: Boolean(token.is_gcp_tos),
            id_token: token.id_token ?? null,
            channel_tokens: token.channel_tokens,
          },
          quota: quota
            ? {
                last_updated: quota.last_updated || Math.floor(Date.now() / 1000),
                is_forbidden: Boolean(quota.is_forbidden),
                forbidden_reason: quota.forbidden_reason ?? null,
                subscription_tier: quota.subscription_tier || 'FREE',
                raw_tier: quota.raw_tier ?? null,
                quota_groups: Array.isArray(quota.quota_groups) ? quota.quota_groups : [],
                models: Array.isArray(quota.models) ? quota.models : [],
              }
            : undefined,
        };

        const existed = existingEmails.has(email.toLowerCase());
        const saved = this.upsertAccount(record);
        if (existed) {
          updated++;
        } else {
          imported++;
          existingEmails.add(email.toLowerCase());
        }
        if (toolsCurrentId && id === toolsCurrentId) {
          currentEmail = saved.email;
          this.setCurrentAccountId(saved.id);
        }
      } catch {
        skipped++;
      }
    }

    return { imported, updated, skipped, currentEmail };
  }
}
