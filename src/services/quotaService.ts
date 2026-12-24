import {
  CONSUMER_PROJECT_ID,
  DEFAULT_PROJECT_ID,
  FETCH_MODELS_ENDPOINTS,
  LOAD_CODE_ASSIST_ENDPOINTS,
  OFFICIAL_HUB_USER_AGENT,
  QUOTA_SUMMARY_ENDPOINTS,
} from '../core/constants';
import { normalizeTierLabel } from '../core/quotaSummary';
import { AccountRecord, ModelQuotaInfo, QuotaGroup, QuotaSnapshot, TokenData } from '../core/types';
import { ensureFreshToken, refreshAccessToken } from './oauthService';

interface LoadCodeAssistResponse {
  cloudaicompanionProject?: string;
  currentTier?: { id?: string; name?: string };
  paidTier?: { id?: string; name?: string };
  isWorkspaceUser?: boolean;
  allowedTiers?: Array<{ id?: string; name?: string; isDefault?: boolean }>;
  ineligibleTiers?: Array<{ reasonCode?: string; reasonMessage?: string; validationUrl?: string }>;
}

interface QuotaSummaryApiResponse {
  groups?: Array<{
    displayName?: string;
    description?: string;
    buckets?: Array<{
      bucketId?: string;
      window?: string;
      remainingFraction?: number;
      resetTime?: string;
      displayName?: string;
      description?: string;
    }>;
  }>;
}

interface FetchModelsApiResponse {
  models?: Record<
    string,
    {
      disabled?: boolean;
      quotaInfo?: {
        remainingFraction?: number;
        resetTime?: string;
      };
    }
  >;
  agentModelSorts?: Array<{
    groups?: Array<{ modelIds?: string[] }>;
  }>;
}

function buildHeaders(accessToken: string, consumerTrack: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': OFFICIAL_HUB_USER_AGENT,
  };
  if (consumerTrack) {
    headers['X-Aicode-Account-Track'] = 'consumer';
  }
  return headers;
}

function isConsumerTrackAccount(account: AccountRecord, projectId?: string | null): boolean {
  if (projectId === CONSUMER_PROJECT_ID || account.token.project_id === CONSUMER_PROJECT_ID) {
    return true;
  }
  if (account.token.is_gcp_tos) {
    return false;
  }
  const key = (account.token.oauth_client_key || '').toLowerCase();
  if (key === 'antigravity_unified') {
    return true;
  }
  const raw = (account.quota?.raw_tier || '').toLowerCase();
  return raw.startsWith('ws-');
}

function isTrackMismatch403(body: string): boolean {
  const lower = body.toLowerCase();
  return (
    lower.includes('track') ||
    lower.includes('consumer') ||
    lower.includes('subscription') ||
    lower.includes('aicode-consumers')
  );
}

function isAccountBlock403(body: string): { blocked: boolean; reason?: string } {
  const lower = body.toLowerCase();
  if (lower.includes('tos_violation') || lower.includes('terms of service')) {
    return { blocked: true, reason: 'TOS_VIOLATION (账号受限)' };
  }
  if (lower.includes('validation_required') || lower.includes('verify your account')) {
    return { blocked: true, reason: 'VALIDATION_REQUIRED (需要验证账号)' };
  }
  if (lower.includes('permission_denied') && !isTrackMismatch403(body)) {
    return { blocked: true, reason: '403 PERMISSION_DENIED (无权限)' };
  }
  return { blocked: false };
}

function classifyAuthError(err: unknown): string | undefined {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (msg.includes('account has been disabled') || msg.includes('account_disabled')) {
    return 'ACCOUNT_DISABLED (账号已被停用)';
  }
  if (msg.includes('invalid_grant') || msg.includes('token has been expired or revoked')) {
    return 'INVALID_GRANT (账号已停用或授权已吊销)';
  }
  if (msg.includes('401') || msg.includes('unauthenticated') || msg.includes('unauthorized')) {
    return '401 UNAUTHENTICATED (账号已停用或授权失效)';
  }
  return undefined;
}

function buildForbiddenResult(
  account: AccountRecord,
  updatedToken: TokenData,
  reason: string,
  tierOverride?: { subscriptionTier?: string; rawTier?: string; projectId?: string | null }
): { updatedAccount: AccountRecord; snapshot: QuotaSnapshot } {
  const snapshot: QuotaSnapshot = {
    last_updated: Math.floor(Date.now() / 1000),
    is_forbidden: true,
    forbidden_reason: reason,
    subscription_tier:
      tierOverride?.subscriptionTier ||
      normalizeTierLabel(account.quota?.subscription_tier, account.quota?.raw_tier),
    raw_tier: tierOverride?.rawTier || account.quota?.raw_tier || 'free-tier',
    quota_groups: [],
    models: [],
  };
  return {
    updatedAccount: {
      ...account,
      token: {
        ...updatedToken,
        project_id: tierOverride?.projectId !== undefined ? tierOverride.projectId : account.token.project_id,
      },
      quota: snapshot,
    },
    snapshot,
  };
}

async function fetchProjectAndTier(
  accessToken: string,
  account: AccountRecord
): Promise<{
  projectId: string | null;
  subscriptionTier: string;
  rawTier: string;
  unauthenticated?: boolean;
  forbidden?: string;
  validationUrl?: string;
}> {
  const consumer = isConsumerTrackAccount(account, account.token.project_id);
  const body = JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } });
  let saw401 = false;

  for (const url of LOAD_CODE_ASSIST_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildHeaders(accessToken, consumer),
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401) {
        saw401 = true;
        break;
      }
      if (res.status === 403) {
        const text = await res.text().catch(() => '');
        const block = isAccountBlock403(text);
        if (block.blocked) {
          return {
            projectId: account.token.project_id || null,
            subscriptionTier: normalizeTierLabel(account.quota?.subscription_tier, account.quota?.raw_tier),
            rawTier: account.quota?.raw_tier || 'free-tier',
            forbidden: block.reason || '403 Forbidden',
          };
        }
        continue;
      }
      if (!res.ok) {
        continue;
      }
      const data = (await res.json()) as LoadCodeAssistResponse;
      const rawTier =
        data.paidTier?.id ||
        data.paidTier?.name ||
        (data.isWorkspaceUser ? 'ENTERPRISE' : undefined) ||
        data.currentTier?.id ||
        data.currentTier?.name ||
        data.allowedTiers?.find((t) => t.id === 'free-tier' || t.isDefault)?.id ||
        'free-tier';

      const subscriptionTier = normalizeTierLabel(undefined, rawTier);
      let forbidden: string | undefined;
      let validationUrl: string | undefined;
      if (!data.paidTier && !data.currentTier && data.ineligibleTiers && data.ineligibleTiers.length > 0) {
        const first = data.ineligibleTiers[0];
        const code = (first.reasonCode || '').toUpperCase();
        if (first.validationUrl) {
          try {
            const u = new URL(first.validationUrl);
            // Google often returns bare `&authuser` with empty value, causing Chrome with multiple
            // signed-in Gmail accounts to silently verify authuser=0 instead of the target account.
            if (!u.searchParams.get('authuser') && account.email) {
              u.searchParams.set('authuser', account.email);
            }
            validationUrl = u.toString();
          } catch {
            validationUrl = first.validationUrl;
          }
        }
        if (code === 'VALIDATION_REQUIRED') {
          forbidden = 'VALIDATION_REQUIRED (需要验证账号)';
        } else if (code === 'TOS_VIOLATION') {
          forbidden = 'TOS_VIOLATION (账号受限)';
        } else if (code) {
          forbidden = `${code} (账号受限)`;
        }
      }
      return {
        projectId: data.cloudaicompanionProject || account.token.project_id || null,
        subscriptionTier,
        rawTier,
        forbidden,
        validationUrl,
      };
    } catch {
      continue;
    }
  }

  return {
    projectId: account.token.project_id || null,
    subscriptionTier: normalizeTierLabel(account.quota?.subscription_tier, account.quota?.raw_tier),
    rawTier: account.quota?.raw_tier || 'free-tier',
    unauthenticated: saw401,
  };
}

async function fetchQuotaSummaryGroups(
  accessToken: string,
  projectId: string,
  initialConsumerTrack: boolean
): Promise<{ groups: QuotaGroup[]; forbidden?: string; unauthenticated?: boolean }> {
  let consumerTrack = initialConsumerTrack;
  const payload = JSON.stringify({ project: projectId });

  for (const url of QUOTA_SUMMARY_ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: buildHeaders(accessToken, consumerTrack),
          body: payload,
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
          const data = (await res.json()) as QuotaSummaryApiResponse;
          const nowMs = Date.now();
          const groups: QuotaGroup[] = (data.groups || []).map((g) => ({
            display_name: g.displayName || '',
            description: g.description || undefined,
            buckets: (g.buckets || []).map((b) => ({
              bucket_id: b.bucketId || '',
              window: b.window || '',
              remaining_fraction: typeof b.remainingFraction === 'number' ? b.remainingFraction : 1,
              reset_time: b.resetTime || '',
              observed_at: nowMs,
              display_name: b.displayName || undefined,
              description: b.description || undefined,
            })),
          }));
          return { groups };
        }
        if (res.status === 401) {
          return { groups: [], unauthenticated: true };
        }
        if (res.status === 403) {
          const text = await res.text().catch(() => '');
          if (!consumerTrack && attempt === 0 && isTrackMismatch403(text)) {
            consumerTrack = true;
            continue;
          }
          const block = isAccountBlock403(text);
          if (block.blocked) {
            return { groups: [], forbidden: block.reason || '403 Forbidden' };
          }
        }
        break;
      } catch {
        break;
      }
    }
  }

  return { groups: [] };
}

async function fetchAvailableModels(
  accessToken: string,
  projectId: string,
  consumerTrack: boolean
): Promise<{ models: ModelQuotaInfo[]; forbidden?: string; unauthenticated?: boolean }> {
  const payload = JSON.stringify({ project: projectId });

  for (const url of FETCH_MODELS_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildHeaders(accessToken, consumerTrack),
        body: payload,
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401) {
        return { models: [], unauthenticated: true };
      }
      if (res.status === 403) {
        const text = await res.text().catch(() => '');
        const block = isAccountBlock403(text);
        if (block.blocked) {
          return { models: [], forbidden: block.reason || '403 Forbidden' };
        }
        continue;
      }
      if (!res.ok) {
        continue;
      }
      const data = (await res.json()) as FetchModelsApiResponse;
      const supportedIds = new Set<string>();
      for (const sort of data.agentModelSorts || []) {
        for (const grp of sort.groups || []) {
          for (const id of grp.modelIds || []) {
            supportedIds.add(id.trim().toLowerCase());
          }
        }
      }

      const models: ModelQuotaInfo[] = [];
      for (const [name, info] of Object.entries(data.models || {})) {
        const lower = name.trim().toLowerCase();
        if (info.disabled || lower.includes('disabled') || lower === 'gemini-flash-worker-agy') {
          continue;
        }
        if (supportedIds.size > 0 && !supportedIds.has(lower)) {
          continue;
        }
        const frac = info.quotaInfo?.remainingFraction;
        models.push({
          name,
          percentage: typeof frac === 'number' ? Math.round(Math.max(0, Math.min(1, frac)) * 100) : 100,
          reset_time: info.quotaInfo?.resetTime,
        });
      }
      return { models };
    } catch {
      continue;
    }
  }

  return { models: [] };
}

export async function refreshAccountQuota(account: AccountRecord): Promise<{
  updatedAccount: AccountRecord;
  snapshot: QuotaSnapshot;
}> {
  let accessToken: string;
  let updatedToken: TokenData;
  let tokenChanged: boolean;

  try {
    const fresh = await ensureFreshToken(account);
    accessToken = fresh.accessToken;
    updatedToken = fresh.updatedToken;
    tokenChanged = fresh.tokenChanged;
  } catch (err) {
    const authReason = classifyAuthError(err);
    if (authReason) {
      return buildForbiddenResult(account, account.token, authReason);
    }
    throw err;
  }

  for (let pass = 0; pass < 2; pass++) {
    const projectRes = await fetchProjectAndTier(accessToken, account);
    if (projectRes.unauthenticated) {
      if (pass === 0 && !tokenChanged) {
        try {
          const refreshed = await refreshAccessToken(account.token.refresh_token, account.token.oauth_client_key);
          const nowSec = Math.floor(Date.now() / 1000);
          const expiresIn = refreshed.expires_in || 3599;
          updatedToken = {
            ...updatedToken,
            access_token: refreshed.access_token,
            refresh_token: refreshed.refresh_token || updatedToken.refresh_token,
            expires_in: expiresIn,
            expiry_timestamp: nowSec + expiresIn,
            token_type: refreshed.token_type || 'Bearer',
            id_token: refreshed.id_token || updatedToken.id_token,
            oauth_client_key: updatedToken.oauth_client_key || refreshed.clientKey,
          };
          accessToken = updatedToken.access_token;
          tokenChanged = true;
          continue;
        } catch (err) {
          const authReason = classifyAuthError(err) || '401 UNAUTHENTICATED (账号已停用或授权失效)';
          return buildForbiddenResult(account, updatedToken, authReason);
        }
      }
      return buildForbiddenResult(account, updatedToken, '401 UNAUTHENTICATED (账号已停用或授权已吊销)');
    }

    const { projectId, subscriptionTier, rawTier } = projectRes;
    const effectiveProject = projectId || DEFAULT_PROJECT_ID;
    const consumerTrack = effectiveProject === CONSUMER_PROJECT_ID || isConsumerTrackAccount(account, projectId);

    const [summaryRes, modelsRes] = await Promise.all([
      fetchQuotaSummaryGroups(accessToken, effectiveProject, consumerTrack),
      fetchAvailableModels(accessToken, effectiveProject, consumerTrack),
    ]);

    if (summaryRes.unauthenticated || modelsRes.unauthenticated) {
      if (pass === 0 && !tokenChanged) {
        try {
          const refreshed = await refreshAccessToken(account.token.refresh_token, account.token.oauth_client_key);
          const nowSec = Math.floor(Date.now() / 1000);
          const expiresIn = refreshed.expires_in || 3599;
          updatedToken = {
            ...updatedToken,
            access_token: refreshed.access_token,
            refresh_token: refreshed.refresh_token || updatedToken.refresh_token,
            expires_in: expiresIn,
            expiry_timestamp: nowSec + expiresIn,
            token_type: refreshed.token_type || 'Bearer',
            id_token: refreshed.id_token || updatedToken.id_token,
            oauth_client_key: updatedToken.oauth_client_key || refreshed.clientKey,
          };
          accessToken = updatedToken.access_token;
          tokenChanged = true;
          continue;
        } catch (err) {
          const authReason = classifyAuthError(err) || '401 UNAUTHENTICATED (账号已停用或授权失效)';
          return buildForbiddenResult(account, updatedToken, authReason, { subscriptionTier, rawTier, projectId });
        }
      }
      return buildForbiddenResult(account, updatedToken, '401 UNAUTHENTICATED (账号已停用或授权已吊销)', {
        subscriptionTier,
        rawTier,
        projectId,
      });
    }

    const forbiddenReason = projectRes.forbidden || summaryRes.forbidden || modelsRes.forbidden || null;
    const snapshot: QuotaSnapshot = {
      last_updated: Math.floor(Date.now() / 1000),
      is_forbidden: Boolean(forbiddenReason),
      forbidden_reason: forbiddenReason,
      validation_url: forbiddenReason ? projectRes.validationUrl || null : null,
      subscription_tier: subscriptionTier,
      raw_tier: rawTier,
      quota_groups: forbiddenReason
        ? []
        : summaryRes.groups.length > 0
          ? summaryRes.groups
          : account.quota?.quota_groups || [],
      models: forbiddenReason ? [] : modelsRes.models.length > 0 ? modelsRes.models : account.quota?.models || [],
    };

    const updatedAccount: AccountRecord = {
      ...account,
      token: {
        ...updatedToken,
        project_id: projectId,
      },
      quota: snapshot,
    };

    return { updatedAccount, snapshot };
  }

  return buildForbiddenResult(account, updatedToken, '401 UNAUTHENTICATED (账号已停用或授权失效)');
}
