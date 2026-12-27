import * as http from 'http';
import * as crypto from 'crypto';
import {
  DEFAULT_SCOPES,
  FLEXIBLE_API_SCOPE,
  GOOGLE_AUTH_URL,
  GOOGLE_TOKEN_URL,
  GOOGLE_USERINFO_URL,
  OAUTH_CLIENTS,
  OAuthClientConfig,
  TOKEN_REFRESH_SKEW_SECONDS,
} from '../core/constants';
import { AccountRecord, OAuthChannelToken, TokenData } from '../core/types';

export interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
}

export interface GoogleUserInfo {
  email: string;
  name?: string;
}

export interface ActiveOAuthSession {
  authUrl: string;
  redirectUri: string;
  clientKey: string;
  waitForResult: () => Promise<{ email: string; name?: string; token: TokenData; clientKey: string }>;
  completeWithManualCallback: (callbackUrlOrCode: string) => Promise<void>;
  cancel: () => void;
}

export function resolveOAuthClient(clientKey?: string | null): OAuthClientConfig {
  const key = (clientKey || '').trim().toLowerCase();
  if (key === 'antigravity_unified') {
    return OAUTH_CLIENTS.antigravity_unified;
  }
  if (key === 'antigravity_gcp' || key.includes('gcp') || key.includes('vertex')) {
    return OAUTH_CLIENTS.antigravity_gcp;
  }
  return OAUTH_CLIENTS.antigravity_enterprise;
}

export async function refreshAccessToken(
  refreshToken: string,
  preferredClientKey?: string | null
): Promise<GoogleTokenResponse & { clientKey: string }> {
  const primary = resolveOAuthClient(preferredClientKey);
  const candidates: OAuthClientConfig[] = [primary];
  for (const cfg of Object.values(OAUTH_CLIENTS)) {
    if (!candidates.some((c) => c.clientId === cfg.clientId)) {
      candidates.push(cfg);
    }
  }

  let lastError = 'Unknown token refresh error';
  for (const client of candidates) {
    const body = new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });

    if (res.ok) {
      const data = (await res.json()) as GoogleTokenResponse;
      return {
        ...data,
        clientKey: preferredClientKey || client.key,
      };
    }

    const text = await res.text().catch(() => '');
    lastError = `HTTP ${res.status}: ${text.slice(0, 200)}`;
    if (!text.includes('invalid_client') && !text.includes('unauthorized_client') && !text.includes('invalid_grant')) {
      break;
    }
  }

  throw new Error(`刷新 Access Token 失败: ${lastError}`);
}

export async function ensureFreshToken(account: AccountRecord): Promise<{
  accessToken: string;
  tokenChanged: boolean;
  updatedToken: TokenData;
}> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiry =
    account.token.expiry_timestamp > 10_000_000_000
      ? Math.floor(account.token.expiry_timestamp / 1000)
      : account.token.expiry_timestamp;

  if (account.token.access_token && expiry > nowSec + TOKEN_REFRESH_SKEW_SECONDS) {
    return {
      accessToken: account.token.access_token,
      tokenChanged: false,
      updatedToken: account.token,
    };
  }

  const refreshed = await refreshAccessToken(account.token.refresh_token, account.token.oauth_client_key);
  const expiresIn = refreshed.expires_in || 3599;
  const updatedToken: TokenData = {
    ...account.token,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token || account.token.refresh_token,
    expires_in: expiresIn,
    expiry_timestamp: nowSec + expiresIn,
    token_type: refreshed.token_type || 'Bearer',
    id_token: refreshed.id_token || account.token.id_token,
    oauth_client_key: account.token.oauth_client_key || refreshed.clientKey,
  };

  return {
    accessToken: updatedToken.access_token,
    tokenChanged: true,
    updatedToken,
  };
}

export async function ensureFreshUnifiedChannel(account: AccountRecord): Promise<OAuthChannelToken | undefined> {
  const channels = account.token.channel_tokens;
  if (!channels) {
    return undefined;
  }
  const key = Object.keys(channels).find((k) => k.toLowerCase() === 'antigravity_unified');
  if (!key) {
    return undefined;
  }
  const ch = channels[key];
  if (!ch?.refresh_token) {
    return undefined;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const expiry = ch.expiry_timestamp > 10_000_000_000 ? Math.floor(ch.expiry_timestamp / 1000) : ch.expiry_timestamp;
  if (ch.access_token && expiry > nowSec + TOKEN_REFRESH_SKEW_SECONDS) {
    return ch;
  }
  const refreshed = await refreshAccessToken(ch.refresh_token, 'antigravity_unified');
  const expiresIn = refreshed.expires_in || 3599;
  const updated: OAuthChannelToken = {
    ...ch,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token || ch.refresh_token,
    expires_in: expiresIn,
    expiry_timestamp: nowSec + expiresIn,
    token_type: refreshed.token_type || 'Bearer',
    id_token: refreshed.id_token || ch.id_token,
    oauth_client_key: 'antigravity_unified',
  };
  channels[key] = updated;
  return updated;
}

export async function fetchUserInfo(accessToken: string): Promise<GoogleUserInfo> {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`获取 Google 用户信息失败: HTTP ${res.status} ${text.slice(0, 120)}`);
  }
  const data = (await res.json()) as { email?: string; name?: string };
  if (!data.email) {
    throw new Error('Google 用户信息未返回 email');
  }
  return { email: data.email, name: data.name };
}

function decodeJwtEmail(idToken?: string): { email?: string; name?: string } {
  if (!idToken) {
    return {};
  }
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) {
      return {};
    }
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      email?: string;
      name?: string;
    };
    return { email: payload.email, name: payload.name };
  } catch {
    return {};
  }
}

async function fetchEmailFromTokenInfo(accessToken: string): Promise<string | undefined> {
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return undefined;
    }
    const data = (await res.json()) as { email?: string };
    return data.email;
  } catch {
    return undefined;
  }
}

async function exchangeAuthCodeForAccount(
  code: string,
  redirectUri: string,
  client: OAuthClientConfig
): Promise<{ email: string; name?: string; token: TokenData; clientKey: string }> {
  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
    signal: AbortSignal.timeout(20000),
  });

  if (!tokenRes.ok) {
    const text = await tokenRes.text().catch(() => '');
    throw new Error(`换取 Token 失败 (HTTP ${tokenRes.status}): ${text.slice(0, 240)}`);
  }

  const tok = (await tokenRes.json()) as GoogleTokenResponse;
  if (!tok.refresh_token) {
    throw new Error('Google 未返回 refresh_token，请在授权页重新同意权限或先取消历史授权后重试');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresIn = tok.expires_in || 3599;

  let email = '';
  let name: string | undefined;

  // 1. Try id_token JWT first (works even for narrow scopes)
  const fromJwt = decodeJwtEmail(tok.id_token);
  if (fromJwt.email) {
    email = fromJwt.email;
    name = fromJwt.name;
  }

  // 2. Try userinfo endpoint
  if (!email) {
    try {
      const info = await fetchUserInfo(tok.access_token);
      email = info.email;
      name = info.name;
    } catch {
      // fall through to tokeninfo
    }
  }

  // 3. Fallback to Google tokeninfo (works for flexible-api tokens without userinfo scope)
  if (!email) {
    const fromTokenInfo = await fetchEmailFromTokenInfo(tok.access_token);
    if (fromTokenInfo) {
      email = fromTokenInfo;
    }
  }

  if (!email) {
    throw new Error('授权成功但无法解析账号邮箱（建议选择 Standard 通道登录）');
  }

  const tokenData: TokenData = {
    access_token: tok.access_token,
    refresh_token: tok.refresh_token,
    expires_in: expiresIn,
    expiry_timestamp: nowSec + expiresIn,
    token_type: tok.token_type || 'Bearer',
    email,
    oauth_client_key: client.key,
    is_gcp_tos: client.key === 'antigravity_gcp',
    id_token: tok.id_token || null,
  };

  return { email, name, token: tokenData, clientKey: client.key };
}

/**
 * Create a resilient local loopback OAuth session:
 * - Binds to 127.0.0.1 and ::1 (when available) so browser localhost redirects always succeed
 * - Uses %20 encoding (not +) so VS Code openExternal preserves query params cleanly
 * - Supports manual paste of callback URL / code as fallback
 */
export async function createInteractiveOAuthSession(
  clientKey: 'antigravity_enterprise' | 'antigravity_unified' = 'antigravity_enterprise'
): Promise<ActiveOAuthSession> {
  const client = resolveOAuthClient(clientKey);
  const state = crypto.randomUUID();

  let resolveWait!: (res: { email: string; name?: string; token: TokenData; clientKey: string }) => void;
  let rejectWait!: (err: Error) => void;
  let settled = false;

  const resultPromise = new Promise<{ email: string; name?: string; token: TokenData; clientKey: string }>(
    (resolve, reject) => {
      resolveWait = resolve;
      rejectWait = reject;
    }
  );

  const servers: http.Server[] = [];
  let redirectUri = '';

  const cleanup = () => {
    clearTimeout(timeout);
    for (const s of servers) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
  };

  const finishOk = (res: { email: string; name?: string; token: TokenData; clientKey: string }) => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    resolveWait(res);
  };

  const finishErr = (err: Error) => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    rejectWait(err);
  };

  const timeout = setTimeout(() => {
    finishErr(new Error('OAuth 登录超时（5 分钟未收到回调）'));
  }, 5 * 60 * 1000);

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!req.url) {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const parsed = new URL(req.url, 'http://localhost');
    if (parsed.pathname !== '/oauth-callback') {
      res.writeHead(204);
      res.end();
      return;
    }

    const returnedState = parsed.searchParams.get('state');
    const code = parsed.searchParams.get('code');
    const error = parsed.searchParams.get('error');

    if (error) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><body style="font-family:system-ui;padding:32px;background:#111;color:#eee;"><h3>Google OAuth 授权取消或失败：${error}</h3></body></html>`);
      finishErr(new Error(`OAuth 授权失败: ${error}`));
      return;
    }

    if (!code || returnedState !== state) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body style="font-family:system-ui;padding:32px;background:#111;color:#eee;"><h3>OAuth 回调校验失败（state 不匹配）</h3></body></html>');
      finishErr(new Error('OAuth state 校验失败'));
      return;
    }

    try {
      const account = await exchangeAuthCodeForAccount(code, redirectUri, client);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<html><body style="font-family:system-ui;padding:32px;background:#0f172a;color:#e2e8f0;text-align:center;">
          <h2 style="color:#34d399;">授权成功：${account.email}</h2>
          <p>账号已保存到 Antigravity Accounts Switcher，可以关闭此页面返回 VS Code。</p>
        </body></html>`
      );
      finishOk(account);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><body style="font-family:system-ui;padding:32px;background:#111;color:#fca5a5;"><h3>授权处理失败</h3><p>${msg}</p></body></html>`);
      finishErr(err instanceof Error ? err : new Error(msg));
    }
  };

  // Bind IPv4 on random port and use explicit 127.0.0.1 redirect_uri
  // (avoids localhost IPv4/IPv6 dual-stack ambiguity and ensures redirect_uri matches callback 100%)
  const v4Server = http.createServer((req, res) => void handleRequest(req, res));
  const port = await new Promise<number>((resolve, reject) => {
    v4Server.once('error', reject);
    v4Server.listen(0, '127.0.0.1', () => {
      const addr = v4Server.address();
      if (typeof addr === 'object' && addr) {
        resolve(addr.port);
      } else {
        reject(new Error('无法分配本地 OAuth 回调端口'));
      }
    });
  });
  servers.push(v4Server);

  redirectUri = `http://127.0.0.1:${port}/oauth-callback`;

  const scope = client.useFlexibleApiScope
    ? `${FLEXIBLE_API_SCOPE} openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile`
    : DEFAULT_SCOPES;

  // Use encodeURIComponent (%20 instead of +) to survive vscode.Uri.parse / xdg-open intact
  const queryParts: Array<[string, string]> = [
    ['client_id', client.clientId],
    ['redirect_uri', redirectUri],
    ['response_type', 'code'],
    ['scope', scope],
    ['access_type', 'offline'],
    ['prompt', 'consent'],
    ['state', state],
  ];
  if (!client.useFlexibleApiScope) {
    queryParts.push(['include_granted_scopes', 'true']);
  }
  const authUrl = `${GOOGLE_AUTH_URL}?${queryParts
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')}`;

  return {
    authUrl,
    redirectUri,
    clientKey: client.key,
    waitForResult: () => resultPromise,
    completeWithManualCallback: async (callbackUrlOrCode: string) => {
      const trimmed = callbackUrlOrCode.trim();
      if (!trimmed) {
        return;
      }
      let code = trimmed;
      let effectiveRedirectUri = redirectUri;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const u = new URL(trimmed);
        const c = u.searchParams.get('code');
        if (!c) {
          throw new Error('回调链接中未包含 code 参数');
        }
        code = c;
        effectiveRedirectUri = `${u.origin}${u.pathname}`;
      }
      const account = await exchangeAuthCodeForAccount(code, effectiveRedirectUri, client);
      finishOk(account);
    },
    cancel: () => finishErr(new Error('已取消 OAuth 授权')),
  };
}
