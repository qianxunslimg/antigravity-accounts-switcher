import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isRetryableWarmupStatus, runWithWarmupRetry } from '../services/warmupService';

describe('warmupService retry logic', () => {
  it('retries transient network and 5xx failures and succeeds on later attempt', async () => {
    let calls = 0;
    const { result, attempts } = await runWithWarmupRetry(async () => {
      calls++;
      if (calls === 1) {
        return { ok: false, status: undefined, error: 'ECONNRESET' };
      }
      if (calls === 2) {
        return { ok: false, status: 503, error: 'HTTP 503' };
      }
      return { ok: true, status: 200 };
    }, [5, 5]);

    assert.equal(result.ok, true);
    assert.equal(attempts, 3);
  });

  it('stops immediately on non-retryable 403 or 429', async () => {
    let calls = 0;
    const { result, attempts } = await runWithWarmupRetry(async () => {
      calls++;
      return { ok: false, status: 429, error: 'HTTP 429' };
    }, [5, 5]);

    assert.equal(result.ok, false);
    assert.equal(attempts, 1);
    assert.equal(calls, 1);
    assert.equal(isRetryableWarmupStatus(403), false);
    assert.equal(isRetryableWarmupStatus(429), false);
    assert.equal(isRetryableWarmupStatus(502), true);
    assert.equal(isRetryableWarmupStatus(undefined), true);
  });
});
