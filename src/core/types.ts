export interface OAuthChannelToken {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expiry_timestamp: number;
  token_type?: string;
  id_token?: string;
  oauth_client_key?: string;
}

export interface TokenData {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expiry_timestamp: number; // unix seconds
  token_type?: string;
  email?: string;
  project_id?: string | null;
  oauth_client_key?: string;
  is_gcp_tos?: boolean;
  id_token?: string | null;
  channel_tokens?: Record<string, OAuthChannelToken>;
}

export interface QuotaBucket {
  bucket_id: string;
  window: string;
  remaining_fraction: number;
  reset_time: string;
  observed_at?: number;
  display_name?: string;
  description?: string;
}

export interface QuotaGroup {
  display_name: string;
  description?: string;
  buckets: QuotaBucket[];
}

export interface ModelQuotaInfo {
  name: string;
  percentage: number;
  reset_time?: string;
}

export interface QuotaSnapshot {
  last_updated: number; // unix seconds
  is_forbidden: boolean;
  forbidden_reason?: string | null;
  validation_url?: string | null;
  subscription_tier: string; // PRO | ULTRA | FREE | TEAMS STANDARD | TEAMS PREMIUM | ENTERPRISE
  raw_tier?: string | null;
  quota_groups: QuotaGroup[];
  models: ModelQuotaInfo[];
}

export interface AccountRecord {
  id: string;
  email: string;
  name?: string;
  token: TokenData;
  quota?: QuotaSnapshot;
  disabled?: boolean;
  last_used?: number;
  created_at?: number;
  last_warmup_at?: Record<string, number>; // key: "gemini" | "claude", unix ms
}

export interface AccountsStoreData {
  version: number;
  currentAccountId?: string;
  accounts: AccountRecord[];
}

export interface WindowSummary {
  percentage: number; // 0..100 integer
  remainingFraction: number; // 0..1
  resetTime?: string;
  isIdle: boolean; // 100% and no active future reset timer
  isExhausted: boolean;
  description?: string;
}

export interface PoolSummary {
  key: 'gemini' | 'claude';
  label: string;
  available: boolean;
  fiveHour?: WindowSummary;
  weekly?: WindowSummary;
  effectivePercentage: number;
  needsWarmup: boolean; // weekly or 5h is 100% & idle
}

export interface AccountQuotaSummary {
  tierLabel: string;
  isForbidden: boolean;
  forbiddenReason?: string;
  validationUrl?: string;
  gemini: PoolSummary;
  claude: PoolSummary;
  modelTags: string[];
  hasDualChannel: boolean;
  hasUnifiedChannel: boolean;
  hasLegacyChannel: boolean;
  lastUpdated?: number;
}
