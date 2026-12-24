import { WakeupTaskInput } from './wakeupTypes';

export function computeNextWakeupAt(
  task: Pick<WakeupTaskInput, 'scheduleMode' | 'time' | 'days' | 'intervalMinutes'> & { nextRunAt?: number },
  afterMs: number
): number {
  if (task.scheduleMode === 'interval') {
    const interval = task.intervalMinutes;
    if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1 || interval > 10_080) {
      throw new Error('间隔分钟数必须为 1–10080 的整数');
    }
    const step = interval * 60_000;
    const anchor = task.nextRunAt ?? afterMs + step;
    return anchor > afterMs ? anchor : anchor + (Math.floor((afterMs - anchor) / step) + 1) * step;
  }

  const [hours = 0, minutes = 0] = task.time.split(':').map(Number);
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(afterMs);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(hours, minutes, 0, 0);
    if (task.days.includes(candidate.getDay()) && candidate.getTime() > afterMs) {
      return candidate.getTime();
    }
  }
  throw new Error('未选择任何有效的星期');
}

export function validateWakeupTaskInput(input: WakeupTaskInput): WakeupTaskInput {
  if (!input || typeof input !== 'object') {
    throw new Error('无效的唤醒任务参数');
  }
  const name = (input.name || '').trim();
  if (!name || name.length > 80) {
    throw new Error('任务名称长度需在 1–80 字符之间');
  }

  const scheduleMode = input.scheduleMode === 'interval' ? 'interval' : 'calendar';
  if (scheduleMode === 'interval') {
    const iv = Number(input.intervalMinutes);
    if (!Number.isInteger(iv) || iv < 1 || iv > 10_080) {
      throw new Error('定时间隔必须为 1–10080 分钟的整数');
    }
  } else {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time || '')) {
      throw new Error('时间格式必须为 HH:MM');
    }
    if (!Array.isArray(input.days) || input.days.length === 0 || input.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      throw new Error('请至少选择一个执行星期');
    }
  }

  const accountIds = Array.isArray(input.accountIds)
    ? [...new Set(input.accountIds.filter((id) => typeof id === 'string' && id.trim().length > 0))]
    : [];
  if (accountIds.length === 0) {
    throw new Error('请至少选择一个目标账号');
  }

  const targetPool =
    input.targetPool === 'gemini' || input.targetPool === 'claude' || input.targetPool === 'both'
      ? input.targetPool
      : 'both';
  const model = (input.model || 'auto').trim() || 'auto';
  const prompt = (input.prompt || 'Reply with OK.').trim().slice(0, 500) || 'Reply with OK.';

  return {
    id: input.id,
    name,
    enabled: Boolean(input.enabled),
    accountIds,
    scheduleMode,
    time: scheduleMode === 'calendar' ? input.time : '06:15',
    days: scheduleMode === 'calendar' ? [...new Set(input.days)].sort((a, b) => a - b) : [0, 1, 2, 3, 4, 5, 6],
    intervalMinutes: scheduleMode === 'interval' ? Number(input.intervalMinutes) : undefined,
    targetPool,
    model,
    prompt,
  };
}
