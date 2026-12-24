import { AccountQuotaSummary, AccountRecord, PoolSummary, QuotaBucket, QuotaGroup, WindowSummary } from './types';

function isThirdPartyGroup(group: QuotaGroup): boolean {
  const name = `${group.display_name || ''} ${group.description || ''}`.toLowerCase();
  if (name.includes('third-party') || name.includes('third party') || name.includes('claude') || name.includes('gpt')) {
    return true;
  }
  return (group.buckets || []).some((b) => {
    const id = `${b.bucket_id || ''} ${b.display_name || ''}`.toLowerCase();
    return id.includes('3p') || id.includes('claude') || id.includes('gpt');
  });
}

function isGeminiGroup(group: QuotaGroup): boolean {
  if (isThirdPartyGroup(group)) {
    return false;
  }
  const name = (group.display_name || '').toLowerCase();
  if (name.includes('gemini') || name.includes('all models')) {
    return true;
  }
  return (group.buckets || []).some((b) => (b.bucket_id || '').toLowerCase().includes('gemini'));
}

function is5hBucket(b: QuotaBucket): boolean {
  const s = `${b.window || ''} ${b.bucket_id || ''}`.toLowerCase();
  return s.includes('5h') || s.includes('hour');
}

function isWeeklyBucket(b: QuotaBucket): boolean {
  const s = `${b.window || ''} ${b.bucket_id || ''}`.toLowerCase();
  return s.includes('week') || s.includes('7d');
}

function toWindowSummary(bucket: QuotaBucket | undefined, nowMs: number): WindowSummary | undefined {
  if (!bucket) {
    return undefined;
  }
  const fraction = typeof bucket.remaining_fraction === 'number' ? Math.max(0, Math.min(1, bucket.remaining_fraction)) : 1;
  const percentage = Math.round(fraction * 100);
  const resetMs = bucket.reset_time ? Date.parse(bucket.reset_time) : NaN;
  const hasFutureReset = Number.isFinite(resetMs) && resetMs > nowMs;

  // Google returns remaining_fraction=1.0 and either empty reset_time or no "You have used some..." description
  // when a window hasn't started ticking yet, OR returns a reset_time ~7d/5h away with fraction=1.0 and desc=None.
  // Specifically: when fraction >= 0.99995 and there's no active usage description and no future reset, it's idle.
  // Even if Google returns a default reset_time = observed_at + 7d with fraction === 1.0 and description === undefined,
  // check if it's genuinely unstarted.
  const desc = (bucket.description || '').trim();
  const hasUsageDesc = desc.length > 0 && /used|refresh/i.test(desc);
  const isFullUnstarted = fraction >= 0.99995 && !hasUsageDesc;
  const isIdle = percentage >= 100 && (!hasFutureReset || isFullUnstarted);

  return {
    percentage,
    remainingFraction: fraction,
    resetTime: hasFutureReset ? bucket.reset_time : undefined,
    isIdle,
    isExhausted: fraction <= 0.001,
    description: desc || undefined,
  };
}

function buildPoolSummary(
  key: 'gemini' | 'claude',
  label: string,
  groups: QuotaGroup[],
  hasModelInCatalog: boolean,
  nowMs: number,
  isEnterpriseWithoutBuckets: boolean
): PoolSummary {
  const buckets = groups.flatMap((g) => g.buckets || []);
  const b5h = buckets.find(is5hBucket);
  const bWeekly = buckets.find(isWeeklyBucket);

  const fiveHour = toWindowSummary(b5h, nowMs);
  const weekly = toWindowSummary(bWeekly, nowMs);

  // If weekly is exhausted, 5H is effectively 0 and blocked until weekly reset
  let effectiveFiveHour = fiveHour;
  if (weekly?.isExhausted && effectiveFiveHour) {
    effectiveFiveHour = {
      ...effectiveFiveHour,
      percentage: 0,
      remainingFraction: 0,
      resetTime: weekly.resetTime || effectiveFiveHour.resetTime,
      isExhausted: true,
      isIdle: false,
    };
  }

  // Traditional Vertex AI Enterprise with no numeric buckets -> keep 100% fallback (same fix as PR #4366)
  if (isEnterpriseWithoutBuckets && !effectiveFiveHour && !weekly && key === 'gemini') {
    return {
      key,
      label,
      available: true,
      fiveHour: { percentage: 100, remainingFraction: 1, isIdle: false, isExhausted: false },
      weekly: { percentage: 100, remainingFraction: 1, isIdle: false, isExhausted: false },
      effectivePercentage: 100,
      needsWarmup: false,
    };
  }

  const available = Boolean(effectiveFiveHour || weekly || (buckets.length > 0 && hasModelInCatalog));
  if (!available) {
    return {
      key,
      label,
      available: false,
      effectivePercentage: 0,
      needsWarmup: false,
    };
  }

  const effectivePercentage = weekly?.isExhausted
    ? 0
    : Math.min(effectiveFiveHour?.percentage ?? 100, weekly?.percentage ?? 100);

  // Needs warmup when weekly or 5h bucket exists, is at 100%, and timer is idle (hasn't started ticking)
  const needsWarmup = Boolean((weekly && weekly.isIdle) || (effectiveFiveHour && effectiveFiveHour.isIdle));

  return {
    key,
    label,
    available: true,
    fiveHour: effectiveFiveHour,
    weekly,
    effectivePercentage,
    needsWarmup,
  };
}

export function normalizeTierLabel(subscriptionTier?: string | null, rawTier?: string | null): string {
  const raw = (rawTier || '').trim().toLowerCase();
  if (raw.includes('teams-standard') || raw.includes('team-standard')) {
    return 'TEAMS STANDARD';
  }
  if (raw.includes('teams-premium') || raw.includes('team-premium')) {
    return 'TEAMS PREMIUM';
  }
  const tier = (subscriptionTier || '').trim().toUpperCase();
  if (tier) {
    return tier;
  }
  if (raw.includes('ultra')) {
    return 'ULTRA';
  }
  if (raw.includes('pro')) {
    return 'PRO';
  }
  if (raw.includes('enterprise') || raw.startsWith('ws-')) {
    return 'ENTERPRISE';
  }
  return 'FREE';
}

export function summarizeAccountQuota(account: AccountRecord, nowMs: number = Date.now()): AccountQuotaSummary {
  const quota = account.quota;
  const tierLabel = normalizeTierLabel(quota?.subscription_tier, quota?.raw_tier);
  const groups = quota?.quota_groups || [];
  const models = quota?.models || [];

  const geminiGroups = groups.filter(isGeminiGroup);
  const claudeGroups = groups.filter(isThirdPartyGroup);

  const hasGeminiCatalog = models.some((m) => m.name.toLowerCase().includes('gemini'));
  const hasClaudeCatalog = models.some((m) => m.name.toLowerCase().includes('claude'));

  const isEnterprise = tierLabel === 'ENTERPRISE' || tierLabel.startsWith('TEAMS');
  const hasAnyNumericBucket = geminiGroups.some((g) => g.buckets.some((b) => is5hBucket(b) || isWeeklyBucket(b)));

  const gemini = buildPoolSummary(
    'gemini',
    'Gemini',
    geminiGroups,
    hasGeminiCatalog,
    nowMs,
    isEnterprise && !hasAnyNumericBucket && geminiGroups.length > 0
  );
  const claude = buildPoolSummary('claude', 'Claude / 3P', claudeGroups, hasClaudeCatalog, nowMs, false);

  // Extract concise model tags
  const modelNamesLower = models.map((m) => m.name.toLowerCase());
  const modelTags: string[] = [];
  const hasNeon = modelNamesLower.some((n) => n.includes('neon'));
  const hasCarbon = modelNamesLower.some((n) => n.includes('carbon'));
  const hasArgon = modelNamesLower.some((n) => n.includes('argon'));
  const hasHelium = modelNamesLower.some((n) => n.includes('helium'));
  const hasClaude55 = modelNamesLower.some((n) => n.includes('claude') && n.includes('5-5'));
  const hasClaudeAny = modelNamesLower.some((n) => n.includes('claude'));

  const g4Tags = [hasNeon ? 'Neon' : '', hasCarbon ? 'Carbon' : '', hasArgon ? 'Argon' : ''].filter(Boolean);
  if (g4Tags.length > 0) {
    modelTags.push(g4Tags.join(' / '));
  } else if (hasHelium) {
    modelTags.push('Helium / Starter');
  }
  if (hasClaude55) {
    modelTags.push('Claude 5.5');
  } else if (hasClaudeAny) {
    modelTags.push('Claude');
  }

  // Channel analysis
  const channelKeys = new Set<string>(
    [account.token.oauth_client_key, ...Object.keys(account.token.channel_tokens || {})]
      .map((k) => (k || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const hasLegacyChannel = ['antigravity', 'antigravity_enterprise', 'antigravity_personal'].some((k) =>
    channelKeys.has(k)
  );
  const hasUnifiedChannel = channelKeys.has('antigravity_unified') || channelKeys.has('antigravity_gcp');

  return {
    tierLabel,
    isForbidden: Boolean(quota?.is_forbidden),
    forbiddenReason: quota?.forbidden_reason || undefined,
    validationUrl: quota?.validation_url || undefined,
    gemini,
    claude,
    modelTags,
    hasDualChannel: hasLegacyChannel && hasUnifiedChannel,
    hasUnifiedChannel,
    hasLegacyChannel,
    lastUpdated: quota?.last_updated,
  };
}

export function formatRemainingTime(isoTime?: string, nowMs: number = Date.now()): string {
  if (!isoTime) {
    return '未启动';
  }
  const targetMs = Date.parse(isoTime);
  if (!Number.isFinite(targetMs)) {
    return '未启动';
  }
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diffSec === 0) {
    return '已重置';
  }
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}
