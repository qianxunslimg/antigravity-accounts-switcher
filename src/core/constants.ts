export interface OAuthClientConfig {
  key: string;
  label: string;
  clientId: string;
  clientSecret: string;
  useFlexibleApiScope: boolean;
}

// Built-in official Antigravity OAuth clients (matching desktop app & CLI)
export const OAUTH_CLIENTS: Record<string, OAuthClientConfig> = {
  antigravity_enterprise: {
    key: 'antigravity_enterprise',
    label: 'Antigravity Standard (Legacy)',
    clientId: '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com',
    clientSecret: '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',
    useFlexibleApiScope: false,
  },
  antigravity_unified: {
    key: 'antigravity_unified',
    label: 'Antigravity Unified (2.40+)',
    clientId: '884354919052-36trc1jjb3tguiac32ov6cod268c5blh.apps.googleusercontent.com',
    clientSecret: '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',
    useFlexibleApiScope: true,
  },
  antigravity_gcp: {
    key: 'antigravity_gcp',
    label: 'Google Cloud / Vertex AI (Enterprise)',
    clientId: '884354919052-36trc1jjb3tguiac32ov6cod268c5blh.apps.googleusercontent.com',
    clientSecret: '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',
    useFlexibleApiScope: false,
  },
};

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

export const DEFAULT_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
  'https://www.googleapis.com/auth/aicode',
].join(' ');

export const FLEXIBLE_API_SCOPE = 'https://www.googleapis.com/auth/flexible-api';

// Official Antigravity Hub egress User-Agent (matches v2.42.0 baseline)
export const OFFICIAL_HUB_USER_AGENT =
  process.platform === 'linux'
    ? 'antigravity/hub/2.42.0 (aidev_client; os_type=linux; arch=amd64; cl=1047352452)'
    : 'antigravity/hub/2.42.0 (aidev_client; os_type=windows; arch=amd64; cl=1047352452)';

export const DEFAULT_PROJECT_ID = 'bamboo-precept-lgxtn';
export const CONSUMER_PROJECT_ID = 'aicode-consumers';

export const LOAD_CODE_ASSIST_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist',
  'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
];

export const FETCH_MODELS_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:fetchAvailableModels',
];

export const QUOTA_SUMMARY_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary',
];

export const GENERATE_CONTENT_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:generateContent',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:generateContent',
];

export const STREAM_GENERATE_CONTENT_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:streamGenerateContent?alt=sse',
];

export const TOKEN_REFRESH_SKEW_SECONDS = 300;
export const WARMUP_COOLDOWN_MS = 10 * 60 * 1000; // 10 min safety cooldown per account+pool
