import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatRemainingTime, summarizeAccountQuota } from '../core/quotaSummary';
import { AccountRecord } from '../core/types';

function makeAccount(overrides: Partial<AccountRecord>): AccountRecord {
  return {
    id: 'test-1',
    email: 'user@example.com',
    token: {
      access_token: 'at',
      refresh_token: 'rt',
      expires_in: 3599,
      expiry_timestamp: Math.floor(Date.now() / 1000) + 3600,
      oauth_client_key: 'antigravity_enterprise',
    },
    ...overrides,
  };
}

describe('summarizeAccountQuota', () => {
  const nowMs = Date.parse('2026-12-23T11:00:00Z');

  it('preserves real 5H and Weekly buckets for Workspace Team Standard accounts', () => {
    const acc = makeAccount({
      email: 'team-member@example.com',
      quota: {
        last_updated: Math.floor(nowMs / 1000),
        is_forbidden: false,
        subscription_tier: 'ENTERPRISE',
        raw_tier: 'ws-gemini-teams-standard-tier',
        models: [{ name: 'gemini-4-neon-high', percentage: 68 }],
        quota_groups: [
          {
            display_name: 'Gemini Models',
            buckets: [
              {
                bucket_id: 'gemini-5h',
                window: '5h',
                remaining_fraction: 0.28,
                reset_time: '2026-12-23T14:31:00Z',
                description: 'You have used some of your 5-hour limit, it will fully refresh in 3 hours, 31 minutes.',
              },
              {
                bucket_id: 'gemini-weekly',
                window: 'weekly',
                remaining_fraction: 0.54,
                reset_time: '2026-12-30T03:00:00Z',
                description: 'You have used some of your weekly limit, it will fully refresh in 6 days, 16 hours.',
              },
            ],
          },
          {
            display_name: 'Third-Party Models',
            buckets: [],
          },
        ],
      },
    });

    const summary = summarizeAccountQuota(acc, nowMs);
    assert.equal(summary.tierLabel, 'TEAMS STANDARD');
    assert.equal(summary.gemini.fiveHour?.percentage, 28);
    assert.equal(summary.gemini.weekly?.percentage, 54);
    assert.equal(summary.gemini.needsWarmup, false);
    assert.equal(summary.claude.available, false);
  });

  it('detects idle 100% bucket needing warmup when timer has not started', () => {
    const acc = makeAccount({
      email: 'pro@gmail.com',
      quota: {
        last_updated: Math.floor(nowMs / 1000),
        is_forbidden: false,
        subscription_tier: 'PRO',
        raw_tier: 'g1-pro-tier',
        models: [
          { name: 'gemini-4-neon-high', percentage: 100 },
          { name: 'claude-sonnet-5-5-high', percentage: 100 },
        ],
        quota_groups: [
          {
            display_name: 'Gemini Models',
            buckets: [
              { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.6, reset_time: '2026-12-23T15:00:00Z', description: 'You have used some of your 5-hour limit.' },
              { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: '2026-12-30T10:21:26Z' },
            ],
          },
          {
            display_name: 'Claude and GPT models',
            buckets: [
              { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: '' },
              { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: '' },
            ],
          },
        ],
      },
    });

    const summary = summarizeAccountQuota(acc, nowMs);
    assert.equal(summary.gemini.needsWarmup, true);
    assert.equal(summary.claude.needsWarmup, true);
    assert.equal(summary.claude.weekly?.isIdle, true);
  });

  it('zeroes 5H quota when weekly bucket is exhausted', () => {
    const acc = makeAccount({
      quota: {
        last_updated: Math.floor(nowMs / 1000),
        is_forbidden: false,
        subscription_tier: 'PRO',
        models: [],
        quota_groups: [
          {
            display_name: 'Gemini Models',
            buckets: [
              { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.85, reset_time: '2026-12-23T15:00:00Z', description: 'used' },
              { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-29T11:00:00Z', description: 'used' },
            ],
          },
        ],
      },
    });

    const summary = summarizeAccountQuota(acc, nowMs);
    assert.equal(summary.gemini.weekly?.isExhausted, true);
    assert.equal(summary.gemini.fiveHour?.percentage, 0);
    assert.equal(summary.gemini.fiveHour?.resetTime, '2026-12-29T11:00:00Z');
  });

  it('formats remaining countdown cleanly', () => {
    assert.equal(formatRemainingTime('2026-12-23T14:31:00Z', nowMs), '3h 31m');
    assert.equal(formatRemainingTime('2026-12-29T15:00:00Z', nowMs), '6d 4h');
    assert.equal(formatRemainingTime(undefined, nowMs), '未启动');
  });
});
