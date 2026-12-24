import * as crypto from 'crypto';
import {
  CONSUMER_PROJECT_ID,
  DEFAULT_PROJECT_ID,
  GENERATE_CONTENT_ENDPOINTS,
  OFFICIAL_HUB_USER_AGENT,
  STREAM_GENERATE_CONTENT_ENDPOINTS,
  WARMUP_COOLDOWN_MS,
} from '../core/constants';
import { summarizeAccountQuota } from '../core/quotaSummary';
import { AccountRecord } from '../core/types';
import { ensureFreshToken, refreshAccessToken } from './oauthService';

export interface WarmupPoolResult {
  pool: 'gemini' | 'claude';
  model: string;
  success: boolean;
  attempts?: number;
  skipped?: boolean;
  reason?: string;
}

const DEFAULT_RETRY_DELAYS_MS = [1500, 3500];

export function isRetryableWarmupStatus(status?: number): boolean {
  if (status === undefined) {
    return true; // network / timeout error
  }
  return status === 408 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickWarmupCandidates(account: AccountRecord, pool: 'gemini' | 'claude'): string[] {
  const models = (account.quota?.models || []).map((m) => m.name);
  const picked: string[] = [];
  const pushUnique = (name?: string) => {
    if (name && !picked.includes(name)) {
      picked.push(name);
    }
  };

  if (pool === 'gemini') {
    const candidates = models.filter((m) => {
      const l = m.toLowerCase();
      return l.includes('gemini') && !l.includes('image') && !l.includes('argon');
    });
    const preferredOrder = [
      (l: string) => l.includes('flash-lite'),
      (l: string) => l.includes('flash') && !l.includes('thinking'),
      (l: string) => l.includes('hydrogen-low'),
      (l: string) => l.includes('helium-low'),
      (l: string) => l.includes('carbon-low'),
      (l: string) => l.includes('neon-low'),
      () => true,
    ];
    for (const pred of preferredOrder) {
      for (const m of candidates) {
        if (pred(m.toLowerCase())) {
          pushUnique(m);
        }
      }
    }
    pushUnique('gemini-3.5-flash-lite');
    return picked.slice(0, 3);
  }

  const claudeCandidates = models.filter((m) => m.toLowerCase().includes('claude'));
  const preferredClaude = [
    (l: string) => l.includes('sonnet') && l.includes('low'),
    (l: string) => l.includes('sonnet') && l.includes('medium'),
    (l: string) => l.includes('sonnet'),
    (l: string) => l.includes('opus') && l.includes('low'),
    () => true,
  ];
  for (const pred of preferredClaude) {
    for (const m of claudeCandidates) {
      if (pred(m.toLowerCase())) {
        pushUnique(m);
      }
    }
  }
  return picked.slice(0, 2);
}

function buildOfficialWarmupEnvelope(
  projectId: string,
  model: string,
  isWorkspaceOrEnterprise: boolean,
  promptText: string = 'Reply with OK.'
): Record<string, unknown> {
  const sessionId = crypto.randomUUID();
  const requestId = `agent-${crypto.randomUUID()}`;
  const isClaude = model.toLowerCase().includes('claude');

  const innerRequest: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }],
      },
    ],
    generationConfig: isClaude
      ? { maxOutputTokens: 1, temperature: 0 }
      : { maxOutputTokens: 8, temperature: 0 },
    sessionId,
  };

  return {
    project: projectId,
    requestId,
    request: innerRequest,
    model,
    userAgent: isWorkspaceOrEnterprise ? 'jetski' : 'antigravity',
  };
}

export async function runWithWarmupRetry<T extends { ok: boolean; status?: number; error?: string }>(
  attemptFn: (attemptIndex: number) => Promise<T>,
  retryDelaysMs: number[] = DEFAULT_RETRY_DELAYS_MS
): Promise<{ result: T; attempts: number }> {
  const maxAttempts = retryDelaysMs.length + 1;
  let lastResult!: T;

  for (let i = 0; i < maxAttempts; i++) {
    lastResult = await attemptFn(i);
    if (lastResult.ok) {
      return { result: lastResult, attempts: i + 1 };
    }
    if (!isRetryableWarmupStatus(lastResult.status) || i === maxAttempts - 1) {
      return { result: lastResult, attempts: i + 1 };
    }
    await sleep(retryDelaysMs[i]);
  }

  return { result: lastResult, attempts: maxAttempts };
}

async function sendDirectWarmupOnce(
  accessToken: string,
  projectId: string,
  model: string,
  consumerTrack: boolean,
  isWorkspaceOrEnterprise: boolean,
  promptText?: string
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const body = JSON.stringify(
    buildOfficialWarmupEnvelope(projectId, model, isWorkspaceOrEnterprise, promptText || 'Reply with OK.')
  );
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': OFFICIAL_HUB_USER_AGENT,
    Connection: 'close',
  };
  if (consumerTrack) {
    headers['X-Aicode-Account-Track'] = 'consumer';
  }

  const endpoints = [...GENERATE_CONTENT_ENDPOINTS, ...STREAM_GENERATE_CONTENT_ENDPOINTS];
  let lastError = 'All upstream endpoints failed';
  let lastStatus: number | undefined;

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(20000),
      });
      lastStatus = res.status;
      if (res.ok) {
        await res.text().catch(() => '');
        return { ok: true, status: res.status };
      }
      const errText = await res.text().catch(() => '');
      lastError = `HTTP ${res.status}: ${errText.slice(0, 180)}`;
      // Stop immediately on hard auth/quota/permission errors
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        return { ok: false, status: res.status, error: lastError };
      }
    } catch (err) {
      lastStatus = undefined;
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}

export async function warmUpIdlePoolsForAccount(
  account: AccountRecord,
  options: {
    pools?: Array<'gemini' | 'claude'>;
    force?: boolean;
    modelOverride?: string;
    promptOverride?: string;
  } = {}
): Promise<{ results: WarmupPoolResult[]; updatedAccount: AccountRecord }> {
  const summary = summarizeAccountQuota(account);
  if (summary.isForbidden || account.disabled) {
    return {
      results: [{ pool: 'gemini', model: '-', success: false, skipped: true, reason: '账号已禁用或受限' }],
      updatedAccount: account,
    };
  }

  const targetPools: Array<'gemini' | 'claude'> = [];
  if (options.pools && options.pools.length > 0) {
    for (const p of options.pools) {
      if ((p === 'gemini' && summary.gemini.available) || (p === 'claude' && summary.claude.available)) {
        targetPools.push(p);
      }
    }
  } else {
    if (summary.gemini.available && (options.force || summary.gemini.needsWarmup)) {
      targetPools.push('gemini');
    }
    if (summary.claude.available && (options.force || summary.claude.needsWarmup)) {
      targetPools.push('claude');
    }
  }

  if (targetPools.length === 0) {
    return { results: [], updatedAccount: account };
  }

  let { accessToken, updatedToken } = await ensureFreshToken(account);
  const projectId = updatedToken.project_id || DEFAULT_PROJECT_ID;
  const consumerTrack = projectId === CONSUMER_PROJECT_ID || !updatedToken.is_gcp_tos;
  const isWorkspace = !account.email.toLowerCase().endsWith('@gmail.com');

  const nowMs = Date.now();
  const lastWarmupMap = { ...(account.last_warmup_at || {}) };
  const results: WarmupPoolResult[] = [];
  let tokenForceRefreshed = false;

  for (const pool of targetPools) {
    const lastAt = lastWarmupMap[pool] || 0;
    if (!options.force && nowMs - lastAt < WARMUP_COOLDOWN_MS) {
      results.push({
        pool,
        model: '-',
        success: false,
        skipped: true,
        reason: '冷却中，已跳过',
      });
      continue;
    }

    const candidates = options.modelOverride
      ? [options.modelOverride]
      : pickWarmupCandidates(account, pool);

    if (candidates.length === 0) {
      results.push({
        pool,
        model: '-',
        success: false,
        skipped: true,
        reason: '未找到可用的轻量模型',
      });
      continue;
    }

    let chosenModel = candidates[0];
    let totalAttempts = 0;
    let finalRes: { ok: boolean; status?: number; error?: string } = { ok: false, error: '未执行' };

    for (const model of candidates) {
      chosenModel = model;
      const { result, attempts } = await runWithWarmupRetry(async () => {
        const res = await sendDirectWarmupOnce(
          accessToken,
          projectId,
          model,
          consumerTrack,
          isWorkspace,
          options.promptOverride
        );

        // If access token was unexpectedly rejected (401), force-refresh once and retry immediately
        if (!res.ok && res.status === 401 && !tokenForceRefreshed && updatedToken.refresh_token) {
          tokenForceRefreshed = true;
          try {
            const refreshed = await refreshAccessToken(updatedToken.refresh_token, updatedToken.oauth_client_key);
            const nowSec = Math.floor(Date.now() / 1000);
            updatedToken = {
              ...updatedToken,
              access_token: refreshed.access_token,
              refresh_token: refreshed.refresh_token || updatedToken.refresh_token,
              expires_in: refreshed.expires_in || 3599,
              expiry_timestamp: nowSec + (refreshed.expires_in || 3599),
              id_token: refreshed.id_token || updatedToken.id_token,
            };
            accessToken = updatedToken.access_token;
            return sendDirectWarmupOnce(
              accessToken,
              projectId,
              model,
              consumerTrack,
              isWorkspace,
              options.promptOverride
            );
          } catch {
            return res;
          }
        }

        return res;
      });

      totalAttempts += attempts;
      finalRes = result;

      if (finalRes.ok) {
        break;
      }
      // Only fall back to a secondary candidate model if the first model returned 400/404
      if (finalRes.status !== 400 && finalRes.status !== 404) {
        break;
      }
    }

    if (finalRes.ok) {
      lastWarmupMap[pool] = Date.now();
      results.push({ pool, model: chosenModel, success: true, attempts: totalAttempts });
    } else {
      results.push({
        pool,
        model: chosenModel,
        success: false,
        attempts: totalAttempts,
        reason: `${finalRes.error || '请求失败'}${totalAttempts > 1 ? `（已重试 ${totalAttempts - 1} 次）` : ''}`,
      });
    }
  }

  const updatedAccount: AccountRecord = {
    ...account,
    token: updatedToken,
    last_warmup_at: lastWarmupMap,
  };

  return { results, updatedAccount };
}
