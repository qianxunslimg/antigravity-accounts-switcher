import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { AccountRecord, TokenData } from '../core/types';
import { ensureFreshToken, ensureFreshUnifiedChannel, fetchUserInfo } from './oauthService';

const execFileAsync = promisify(execFile);

const LOGIN_COLLECTION = '/org/freedesktop/secrets/collection/login';

export interface SwitchResult {
  email: string;
  keyringWritten: boolean;
  unifiedKeyringWritten: boolean;
  filesWritten: string[];
  restartedProcesses: number;
  warnings: string[];
}

function toRfc3339Micros(expirySeconds: number): string {
  const sec = expirySeconds > 10_000_000_000 ? Math.floor(expirySeconds / 1000) : expirySeconds;
  const iso = new Date(sec * 1000).toISOString(); // e.g. 2026-12-23T12:00:00.000Z
  return iso.replace(/\.(\d{3})Z$/, '.$1000Z');
}

function buildKeyringPayload(
  email: string,
  accessToken: string,
  refreshToken: string,
  expiryTimestamp: number,
  expiresIn: number,
  idToken?: string | null,
  unified?: boolean
): string {
  const payload: Record<string, unknown> = {
    token: {
      access_token: accessToken,
      token_type: 'Bearer',
      refresh_token: refreshToken,
      expiry: toRfc3339Micros(expiryTimestamp),
      expires_in: expiresIn || 3599,
    },
    auth_method: 'consumer',
    id_token_email: email,
  };
  if (idToken) {
    payload.id_token = idToken;
  }
  if (unified) {
    payload.unified = true;
  }
  return JSON.stringify(payload);
}

function secretToolStore(args: string[], stdinContent: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('secret-tool', args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, LC_ALL: 'C' },
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('secret-tool 写入超时 (10s)'));
    }, 10000);

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`secret-tool 退出码 ${code}: ${stderr.trim()}`));
      }
    });
    child.stdin.write(stdinContent, 'utf8');
    child.stdin.end();
  });
}

async function writeLinuxKeyringItem(username: 'antigravity' | 'antigravity-unified', payloadJson: string): Promise<void> {
  const label = `Password for '${username}' on 'gemini'`;
  let loginErr: Error | undefined;
  let defaultErr: Error | undefined;

  try {
    await secretToolStore(
      ['store', `--collection=${LOGIN_COLLECTION}`, `--label=${label}`, 'service', 'gemini', 'username', username],
      payloadJson
    );
  } catch (err) {
    loginErr = err instanceof Error ? err : new Error(String(err));
  }

  try {
    await secretToolStore(
      ['store', `--label=${label}`, 'service', 'gemini', 'username', username],
      payloadJson
    );
  } catch (err) {
    defaultErr = err instanceof Error ? err : new Error(String(err));
  }

  if (loginErr && defaultErr) {
    throw loginErr;
  }
}

function writeAtomicPrivateFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function syncAppStorageOnboarding(email: string, isGcpTos: boolean): string | undefined {
  const candidate = path.join(os.homedir(), '.config', 'Antigravity', 'app_storage.json');
  if (!fs.existsSync(candidate)) {
    return undefined;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return undefined;
    }
    const tosStr = isGcpTos ? 'true' : 'false';
    raw['agy.onboarding.lastLoginUsername'] = email;
    raw['agy.onboarding.lastLoginIsGcpTos'] = tosStr;
    raw['jetski.onboarding.lastLoginUsername'] = email;
    raw['jetski.onboarding.lastLoginIsGcpTos'] = tosStr;
    raw['ide-install-wizard-shown'] = 'true';
    writeAtomicPrivateFile(candidate, JSON.stringify(raw, null, 2));
    return candidate;
  } catch {
    return undefined;
  }
}

async function restartAntigravityLanguageServers(): Promise<number> {
  if (process.platform !== 'linux') {
    return 0;
  }
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,args='], { timeout: 5000 });
    const pids: number[] = [];
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      const match = /^(\d+)\s+(.*)$/.exec(trimmed);
      if (!match) {
        continue;
      }
      const pid = Number(match[1]);
      const args = match[2];
      if (!Number.isFinite(pid) || pid === process.pid) {
        continue;
      }
      // Only target Antigravity language_server / agy hub subprocesses (never kill main Electron window or VS Code)
      const isLs =
        (args.includes('Antigravity') && args.includes('language_server')) ||
        (args.includes('/.gemini/bin/agy') && args.includes('--hub'));
      if (isLs) {
        pids.push(pid);
      }
    }

    let killed = 0;
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGTERM');
        killed++;
      } catch {
        // already exited
      }
    }
    return killed;
  } catch {
    return 0;
  }
}

function decodeJwtEmailFromIdToken(idToken?: string | null): string | undefined {
  if (!idToken) {
    return undefined;
  }
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) {
      return undefined;
    }
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { email?: string };
    return payload.email;
  } catch {
    return undefined;
  }
}

interface RawLocalCredential {
  token?: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    expiry?: string;
    token_type?: string;
  };
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expiry_date?: number;
  token_type?: string;
  id_token?: string;
  id_token_email?: string;
  email?: string;
  unified?: boolean;
}

async function parseRawLocalCredential(
  rawText: string,
  defaultClientKey: string
): Promise<{ email: string; token: TokenData } | undefined> {
  try {
    const parsed = JSON.parse(rawText) as RawLocalCredential;
    const nested = parsed.token;
    const accessToken = nested?.access_token || parsed.access_token || '';
    const refreshToken = nested?.refresh_token || parsed.refresh_token || '';
    if (!refreshToken) {
      return undefined;
    }

    const idToken = parsed.id_token || null;
    let email = parsed.id_token_email || parsed.email || decodeJwtEmailFromIdToken(idToken);
    if (!email && accessToken) {
      try {
        const info = await fetchUserInfo(accessToken);
        email = info.email;
      } catch {
        // ignore
      }
    }
    if (!email) {
      return undefined;
    }

    let expirySec = Math.floor(Date.now() / 1000) + 300;
    if (nested?.expiry) {
      const ms = Date.parse(nested.expiry);
      if (Number.isFinite(ms)) {
        expirySec = Math.floor(ms / 1000);
      }
    } else if (typeof parsed.expiry_date === 'number' && Number.isFinite(parsed.expiry_date)) {
      expirySec = parsed.expiry_date > 10_000_000_000 ? Math.floor(parsed.expiry_date / 1000) : parsed.expiry_date;
    }

    const clientKey = parsed.unified ? 'antigravity_unified' : defaultClientKey;
    return {
      email,
      token: {
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: nested?.expires_in || parsed.expires_in || 3599,
        expiry_timestamp: expirySec,
        token_type: nested?.token_type || parsed.token_type || 'Bearer',
        email,
        oauth_client_key: clientKey,
        id_token: idToken,
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * Read the currently logged-in Antigravity account credentials from local Keyring or ~/.gemini files.
 */
export async function readActiveSystemAccount(): Promise<{ email: string; token: TokenData } | undefined> {
  if (process.platform === 'linux') {
    for (const [username, clientKey] of [
      ['antigravity', 'antigravity_enterprise'],
      ['antigravity-unified', 'antigravity_unified'],
    ] as const) {
      try {
        const { stdout } = await execFileAsync(
          'secret-tool',
          ['lookup', 'service', 'gemini', 'username', username],
          { timeout: 3000 }
        );
        const found = await parseRawLocalCredential(stdout.trim(), clientKey);
        if (found) {
          return found;
        }
      } catch {
        // try next
      }
    }
  }

  const fileCandidates: Array<[string, string]> = [
    [path.join(os.homedir(), '.gemini', 'jetski-standalone-oauth-token'), 'antigravity_enterprise'],
    [path.join(os.homedir(), '.gemini', 'antigravity', 'antigravity-oauth-token'), 'antigravity_enterprise'],
    [path.join(os.homedir(), '.gemini', 'oauth_creds.json'), 'antigravity_enterprise'],
  ];
  for (const [file, clientKey] of fileCandidates) {
    if (!fs.existsSync(file)) {
      continue;
    }
    try {
      const found = await parseRawLocalCredential(fs.readFileSync(file, 'utf8'), clientKey);
      if (found) {
        return found;
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

/**
 * Detect which email is currently active in local Antigravity credentials (keyring or ~/.gemini fallback).
 */
export async function detectActiveSystemEmail(): Promise<string | undefined> {
  if (process.platform === 'linux') {
    for (const username of ['antigravity-unified', 'antigravity'] as const) {
      try {
        const { stdout } = await execFileAsync(
          'secret-tool',
          ['lookup', 'service', 'gemini', 'username', username],
          { timeout: 3000 }
        );
        const parsed = JSON.parse(stdout.trim()) as { id_token_email?: string };
        if (parsed.id_token_email) {
          return parsed.id_token_email;
        }
      } catch {
        // try next keyring item
      }
    }
  }

  const candidates = [
    path.join(os.homedir(), '.gemini', 'jetski-standalone-oauth-token'),
    path.join(os.homedir(), '.gemini', 'antigravity', 'antigravity-oauth-token'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) {
      continue;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { id_token_email?: string };
      if (parsed.id_token_email) {
        return parsed.id_token_email;
      }
    } catch {
      continue;
    }
  }

  const appStorage = path.join(os.homedir(), '.config', 'Antigravity', 'app_storage.json');
  if (fs.existsSync(appStorage)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(appStorage, 'utf8')) as Record<string, string>;
      return parsed['agy.onboarding.lastLoginUsername'] || parsed['jetski.onboarding.lastLoginUsername'];
    } catch {
      // ignore
    }
  }
  return undefined;
}

/**
 * Safely switch the local Antigravity active account (Linux Secret Service + file fallbacks + onboarding sync + optional LS hot-reload).
 * Does NOT start any local proxy or modify any unrelated system state.
 */
export async function switchActiveAccount(
  account: AccountRecord,
  options: { hotSwitchLanguageServer?: boolean } = {}
): Promise<{ result: SwitchResult; updatedAccount: AccountRecord }> {
  const warnings: string[] = [];
  const filesWritten: string[] = [];

  const { updatedToken } = await ensureFreshToken(account);
  const updatedAccount: AccountRecord = {
    ...account,
    token: updatedToken,
    last_used: Math.floor(Date.now() / 1000),
  };

  const primaryPayload = buildKeyringPayload(
    updatedAccount.email,
    updatedToken.access_token,
    updatedToken.refresh_token,
    updatedToken.expiry_timestamp,
    updatedToken.expires_in,
    updatedToken.id_token,
    false
  );

  // 1. Write file fallbacks first (fast & atomic)
  const geminiDir = path.join(os.homedir(), '.gemini');
  const standalonePath = path.join(geminiDir, 'jetski-standalone-oauth-token');
  writeAtomicPrivateFile(standalonePath, JSON.stringify(JSON.parse(primaryPayload), null, 2));
  filesWritten.push(standalonePath);

  const hubTokenPath = path.join(geminiDir, 'antigravity', 'antigravity-oauth-token');
  if (fs.existsSync(path.dirname(hubTokenPath))) {
    writeAtomicPrivateFile(hubTokenPath, JSON.stringify(JSON.parse(primaryPayload), null, 2));
    filesWritten.push(hubTokenPath);
  }

  const oauthCredsPath = path.join(geminiDir, 'oauth_creds.json');
  const expiryMs =
    updatedToken.expiry_timestamp > 10_000_000_000
      ? updatedToken.expiry_timestamp
      : updatedToken.expiry_timestamp * 1000;
  writeAtomicPrivateFile(
    oauthCredsPath,
    JSON.stringify(
      {
        access_token: updatedToken.access_token,
        refresh_token: updatedToken.refresh_token,
        token_type: 'Bearer',
        expiry_date: expiryMs,
        id_token: updatedToken.id_token || undefined,
      },
      null,
      2
    )
  );
  filesWritten.push(oauthCredsPath);

  // 2. Sync onboarding metadata in app_storage.json to prevent TOS popup
  const onboardingFile = syncAppStorageOnboarding(updatedAccount.email, Boolean(updatedToken.is_gcp_tos));
  if (onboardingFile) {
    filesWritten.push(onboardingFile);
  }

  // 3. Write Linux Secret Service (Keyring)
  // Always sync BOTH `antigravity` and `antigravity-unified` so modern agy/Antigravity 2.40+
  // never falls back to a stale or missing unified keyring record and prompts "Continue with Google".
  let keyringWritten = false;
  let unifiedKeyringWritten = false;
  let unifiedPayload: string | undefined;
  if (process.platform === 'linux') {
    try {
      await writeLinuxKeyringItem('antigravity', primaryPayload);
      keyringWritten = true;
    } catch (err) {
      warnings.push(`Keyring 写入警告（已回退到本地文件凭据）: ${err instanceof Error ? err.message : String(err)}`);
    }

    const unifiedChannel = await ensureFreshUnifiedChannel(updatedAccount).catch(() => undefined);
    const sel = unifiedChannel || updatedToken;
    unifiedPayload = buildKeyringPayload(
      updatedAccount.email,
      sel.access_token,
      sel.refresh_token,
      sel.expiry_timestamp,
      sel.expires_in,
      sel.id_token,
      true
    );
    try {
      await writeLinuxKeyringItem('antigravity-unified', unifiedPayload);
      unifiedKeyringWritten = true;
    } catch (err) {
      warnings.push(`Unified Keyring 同步警告: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 4. Optionally hot-restart Antigravity language_server / agy hub subprocesses
  let restartedProcesses = 0;
  if (options.hotSwitchLanguageServer !== false) {
    restartedProcesses = await restartAntigravityLanguageServers();
    if (restartedProcesses > 0) {
      // Re-write once after killing subprocesses so exiting child can't overwrite with stale token
      writeAtomicPrivateFile(standalonePath, JSON.stringify(JSON.parse(primaryPayload), null, 2));
      if (fs.existsSync(path.dirname(hubTokenPath))) {
        writeAtomicPrivateFile(hubTokenPath, JSON.stringify(JSON.parse(primaryPayload), null, 2));
      }
      if (process.platform === 'linux') {
        if (keyringWritten) {
          await writeLinuxKeyringItem('antigravity', primaryPayload).catch(() => {});
        }
        if (unifiedKeyringWritten && unifiedPayload) {
          await writeLinuxKeyringItem('antigravity-unified', unifiedPayload).catch(() => {});
        }
      }
    }
  }

  return {
    result: {
      email: updatedAccount.email,
      keyringWritten,
      unifiedKeyringWritten,
      filesWritten,
      restartedProcesses,
      warnings,
    },
    updatedAccount,
  };
}
