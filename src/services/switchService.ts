import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { AccountRecord, TokenData } from '../core/types';
import { ensureFreshToken, ensureFreshUnifiedChannel, fetchUserInfo } from './oauthService';

const execFileAsync = promisify(execFile);

const LOGIN_COLLECTION = '/org/freedesktop/secrets/collection/login';
const WINDOWS_CRED_MAX_BYTES = 2560;
const ALLOWED_CRED_USERNAMES = new Set(['antigravity', 'antigravity-unified']);

export type CredUsername = 'antigravity' | 'antigravity-unified';

export interface SwitchResult {
  email: string;
  keyringWritten: boolean;
  unifiedKeyringWritten: boolean;
  filesWritten: string[];
  restartedProcesses: number;
  warnings: string[];
}

export function getAppStoragePath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homedir: string = os.homedir()
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
    return path.join(appData, 'Antigravity', 'app_storage.json');
  }
  return path.join(homedir, '.config', 'Antigravity', 'app_storage.json');
}

export function isAntigravityLanguageServerCommand(
  commandLine: string,
  processName?: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!commandLine) {
    return false;
  }
  if (platform === 'win32') {
    const name = (processName || '').trim().toLowerCase();
    // Never kill main Electron window or VS Code itself
    if (name === 'code.exe' || name === 'code' || name === 'antigravity.exe' || name === 'antigravity') {
      return false;
    }
    const normalized = commandLine.replace(/\\/g, '/').toLowerCase();
    const isLs =
      (name.includes('language_server') || (!name && normalized.includes('language_server'))) &&
      normalized.includes('antigravity');
    const isAgyHub =
      (name === 'agy.exe' || name === 'agy' || !name) &&
      normalized.includes('/.gemini/bin/agy') &&
      normalized.includes('--hub');
    return isLs || isAgyHub;
  }
  return (
    (commandLine.includes('Antigravity') && commandLine.includes('language_server')) ||
    (commandLine.includes('/.gemini/bin/agy') && commandLine.includes('--hub'))
  );
}

/**
 * Windows Credential Manager enforces CRED_MAX_CREDENTIAL_BLOB_SIZE (2560 bytes).
 * zalando/go-keyring stores credential blobs as raw UTF-8 bytes under target "service:user".
 */
export function prepareWindowsCredentialBlob(
  payloadJson: string,
  maxBytes: number = WINDOWS_CRED_MAX_BYTES
): { blob: Buffer; trimmedIdToken: boolean } {
  const full = Buffer.from(payloadJson, 'utf8');
  if (full.length <= maxBytes) {
    return { blob: full, trimmedIdToken: false };
  }
  const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
  delete parsed.id_token;
  const trimmed = Buffer.from(JSON.stringify(parsed), 'utf8');
  if (trimmed.length > maxBytes) {
    throw new Error(`凭据体积 ${trimmed.length} 字节，超出 Windows 凭据管理器上限 (${maxBytes} 字节)`);
  }
  return { blob: trimmed, trimmedIdToken: true };
}

export function decodeWindowsCredentialBlob(raw: Buffer): string {
  if (!raw || raw.length === 0) {
    return '';
  }
  const utf8 = raw.toString('utf8').replace(/^\uFEFF/, '').replace(/\0+$/, '').trim();
  if (utf8.startsWith('{') && !utf8.includes('\0')) {
    return utf8;
  }
  if (raw.length % 2 === 0) {
    const utf16 = raw.toString('utf16le').replace(/^\uFEFF/, '').replace(/\0+$/, '').trim();
    if (utf16.startsWith('{') && !utf16.includes('\0')) {
      return utf16;
    }
  }
  return utf8;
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

const WIN_CRED_CSHARP = `
using System;
using System.Runtime.InteropServices;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;

public static class AgyWinCred {
  public const uint CRED_TYPE_GENERIC = 1;
  public const uint CRED_PERSIST_LOCAL_MACHINE = 2;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public IntPtr TargetName;
    public IntPtr Comment;
    public FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public IntPtr TargetAlias;
    public IntPtr UserName;
  }

  [DllImport("Advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredWrite([In] ref CREDENTIAL cred, uint flags);

  [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredRead(string target, uint type, int reservedFlag, out IntPtr credentialPtr);

  [DllImport("Advapi32.dll", EntryPoint = "CredFree")]
  public static extern void CredFree(IntPtr cred);

  public static void WriteGeneric(string target, string user, byte[] blob) {
    IntPtr targetPtr = IntPtr.Zero;
    IntPtr userPtr = IntPtr.Zero;
    IntPtr blobPtr = IntPtr.Zero;
    try {
      targetPtr = Marshal.StringToCoTaskMemUni(target);
      userPtr = Marshal.StringToCoTaskMemUni(user);
      blobPtr = Marshal.AllocHGlobal(blob.Length);
      Marshal.Copy(blob, 0, blobPtr, blob.Length);
      var cred = new CREDENTIAL {
        Type = CRED_TYPE_GENERIC,
        TargetName = targetPtr,
        UserName = userPtr,
        CredentialBlobSize = (uint)blob.Length,
        CredentialBlob = blobPtr,
        Persist = CRED_PERSIST_LOCAL_MACHINE
      };
      if (!CredWrite(ref cred, 0)) {
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      }
    } finally {
      if (targetPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(targetPtr);
      if (userPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(userPtr);
      if (blobPtr != IntPtr.Zero) Marshal.FreeHGlobal(blobPtr);
    }
  }

  public static string ReadGenericBase64(string target) {
    IntPtr ptr;
    if (!CredRead(target, CRED_TYPE_GENERIC, 0, out ptr)) {
      int err = Marshal.GetLastWin32Error();
      if (err == 1168) return "";
      throw new System.ComponentModel.Win32Exception(err);
    }
    try {
      var cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
      if (cred.CredentialBlobSize == 0 || cred.CredentialBlob == IntPtr.Zero) return "";
      var bytes = new byte[cred.CredentialBlobSize];
      Marshal.Copy(cred.CredentialBlob, bytes, 0, bytes.Length);
      return Convert.ToBase64String(bytes);
    } finally {
      CredFree(ptr);
    }
  }
}
`;

function runPowerShell(script: string, envVars: Record<string, string>, stdinBuffer?: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, ...envVars },
      }
    );
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('PowerShell 执行超时 (15s)'));
    }, 15000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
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
        resolve(stdout);
      } else {
        reject(new Error(`PowerShell 退出码 ${code}: ${stderr.trim()}`));
      }
    });
    if (stdinBuffer) {
      child.stdin.write(stdinBuffer);
    }
    child.stdin.end();
  });
}

async function writeWindowsCredentialItem(
  username: CredUsername,
  payloadJson: string
): Promise<{ trimmedIdToken: boolean }> {
  if (!ALLOWED_CRED_USERNAMES.has(username)) {
    throw new Error(`非法的凭据用户名: ${username}`);
  }
  const { blob, trimmedIdToken } = prepareWindowsCredentialBlob(payloadJson);
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition $env:AGY_CRED_CS -Language CSharp
$in = [Console]::OpenStandardInput()
$ms = New-Object System.IO.MemoryStream
$in.CopyTo($ms)
[AgyWinCred]::WriteGeneric($env:AGY_CRED_TARGET, $env:AGY_CRED_USER, $ms.ToArray())
`;
  await runPowerShell(
    script,
    {
      AGY_CRED_CS: WIN_CRED_CSHARP,
      AGY_CRED_TARGET: `gemini:${username}`,
      AGY_CRED_USER: username,
    },
    blob
  );
  return { trimmedIdToken };
}

async function readWindowsCredentialItem(username: CredUsername): Promise<string | undefined> {
  if (!ALLOWED_CRED_USERNAMES.has(username)) {
    return undefined;
  }
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition $env:AGY_CRED_CS -Language CSharp
$b64 = [AgyWinCred]::ReadGenericBase64($env:AGY_CRED_TARGET)
if ($b64) { [Console]::Out.Write($b64) }
`;
  const b64 = (
    await runPowerShell(script, {
      AGY_CRED_CS: WIN_CRED_CSHARP,
      AGY_CRED_TARGET: `gemini:${username}`,
    })
  ).trim();
  if (!b64) {
    return undefined;
  }
  const decoded = decodeWindowsCredentialBlob(Buffer.from(b64, 'base64'));
  return decoded || undefined;
}

function writeAtomicPrivateFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')) {
      fs.writeFileSync(filePath, content, { mode: 0o600 });
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
      return;
    }
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

function syncAppStorageOnboarding(email: string, isGcpTos: boolean): string | undefined {
  const candidate = getAppStoragePath();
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
  if (process.platform === 'win32') {
    try {
      const script =
        'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress';
      const stdout = await runPowerShell(script, {});
      const trimmed = stdout.trim();
      if (!trimmed) {
        return 0;
      }
      const parsed = JSON.parse(trimmed) as
        | { ProcessId?: number; Name?: string; CommandLine?: string }
        | Array<{ ProcessId?: number; Name?: string; CommandLine?: string }>;
      const procs = Array.isArray(parsed) ? parsed : [parsed];
      let killed = 0;
      for (const proc of procs) {
        const pid = Number(proc.ProcessId);
        if (!Number.isFinite(pid) || pid <= 0 || pid === process.pid) {
          continue;
        }
        if (isAntigravityLanguageServerCommand(proc.CommandLine || '', proc.Name || '', 'win32')) {
          try {
            process.kill(pid, 'SIGTERM');
            killed++;
          } catch {
            // already exited
          }
        }
      }
      return killed;
    } catch {
      return 0;
    }
  }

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
      if (isAntigravityLanguageServerCommand(args, undefined, 'linux')) {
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
  } else if (process.platform === 'win32') {
    for (const [username, clientKey] of [
      ['antigravity', 'antigravity_enterprise'],
      ['antigravity-unified', 'antigravity_unified'],
    ] as const) {
      try {
        const raw = await readWindowsCredentialItem(username);
        if (raw) {
          const found = await parseRawLocalCredential(raw, clientKey);
          if (found) {
            return found;
          }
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
  } else if (process.platform === 'win32') {
    for (const username of ['antigravity-unified', 'antigravity'] as const) {
      try {
        const raw = await readWindowsCredentialItem(username);
        if (raw) {
          const parsed = JSON.parse(raw) as { id_token_email?: string };
          if (parsed.id_token_email) {
            return parsed.id_token_email;
          }
        }
      } catch {
        // try next credential item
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

  const appStorage = getAppStoragePath();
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

  // 3. Write OS credential store (Linux Secret Service or Windows Credential Manager)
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
  } else if (process.platform === 'win32') {
    let trimmedAny = false;
    try {
      const res = await writeWindowsCredentialItem('antigravity', primaryPayload);
      keyringWritten = true;
      trimmedAny = trimmedAny || res.trimmedIdToken;
    } catch (err) {
      warnings.push(
        `Windows 凭据管理器写入警告（已回退到本地文件凭据）: ${err instanceof Error ? err.message : String(err)}`
      );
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
      const res = await writeWindowsCredentialItem('antigravity-unified', unifiedPayload);
      unifiedKeyringWritten = true;
      trimmedAny = trimmedAny || res.trimmedIdToken;
    } catch (err) {
      warnings.push(`Windows Unified 凭据同步警告: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (trimmedAny) {
      warnings.push('凭据超过 Windows 2560 字节上限，已自动省略凭据库中的 id_token（本地文件仍保留完整字段）。');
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
      } else if (process.platform === 'win32') {
        if (keyringWritten) {
          await writeWindowsCredentialItem('antigravity', primaryPayload).catch(() => {});
        }
        if (unifiedKeyringWritten && unifiedPayload) {
          await writeWindowsCredentialItem('antigravity-unified', unifiedPayload).catch(() => {});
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
