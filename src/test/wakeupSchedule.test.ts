import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeNextWakeupAt, validateWakeupTaskInput } from '../core/wakeupSchedule';

describe('wakeupSchedule', () => {
  it('computes next calendar occurrence on same day or next selected weekday', () => {
    // 2026-12-23 is Wednesday (getDay() === 3)
    const morning = new Date(2026, 11, 23, 5, 0, 0, 0).getTime();
    const nextSameDay = computeNextWakeupAt(
      { scheduleMode: 'calendar', time: '06:15', days: [3] },
      morning
    );
    const d1 = new Date(nextSameDay);
    assert.equal(d1.getDate(), 23);
    assert.equal(d1.getHours(), 6);
    assert.equal(d1.getMinutes(), 15);

    const evening = new Date(2026, 11, 23, 20, 0, 0, 0).getTime();
    const nextWeek = computeNextWakeupAt(
      { scheduleMode: 'calendar', time: '06:15', days: [3] },
      evening
    );
    const d2 = new Date(nextWeek);
    assert.equal(d2.getDate(), 30);
    assert.equal(d2.getHours(), 6);
  });

  it('computes interval cadence cleanly without replaying missed runs', () => {
    const now = Date.parse('2026-12-23T13:00:00Z');
    const next = computeNextWakeupAt(
      { scheduleMode: 'interval', time: '06:15', days: [0, 1, 2, 3, 4, 5, 6], intervalMinutes: 300 },
      now
    );
    assert.equal(next - now, 300 * 60_000);
  });

  it('validates task inputs', () => {
    const valid = validateWakeupTaskInput({
      name: '早间唤醒',
      enabled: true,
      accountIds: ['a1', 'a1'],
      scheduleMode: 'interval',
      time: '06:15',
      days: [1],
      intervalMinutes: 305,
      targetPool: 'both',
      model: 'auto',
      prompt: 'Reply with OK.',
    });
    assert.deepEqual(valid.accountIds, ['a1']);
    assert.equal(valid.intervalMinutes, 305);

    assert.throws(() =>
      validateWakeupTaskInput({
        name: '',
        enabled: true,
        accountIds: ['a1'],
        scheduleMode: 'calendar',
        time: '06:15',
        days: [1],
        targetPool: 'both',
        model: 'auto',
        prompt: 'hi',
      })
    );
  });
});
