import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  WAKEUP_GRACE_MS,
  WakeupAccountRunResult,
  WakeupRunRecord,
  WakeupState,
  WakeupTask,
  WakeupTaskInput,
} from '../core/wakeupTypes';
import { computeNextWakeupAt, validateWakeupTaskInput } from '../core/wakeupSchedule';
import { AccountRecord } from '../core/types';
import { warmUpIdlePoolsForAccount } from './warmupService';
import { refreshAccountQuota } from './quotaService';
import { AccountStore } from '../storage/accountStore';

const MAX_HISTORY = 30;
const POLL_INTERVAL_MS = 30_000;

export class WakeupService {
  private readonly filePath: string;
  private timer?: NodeJS.Timeout;
  private readonly runningTaskIds = new Set<string>();

  constructor(
    private readonly accountStore: AccountStore,
    private readonly onChanged: () => void,
    customDir?: string
  ) {
    const dir = customDir || path.join(os.homedir(), '.antigravity-accounts-manager');
    this.filePath = path.join(dir, 'wakeup.json');
  }

  private defaultState(): WakeupState {
    return {
      version: 1,
      enabled: false,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
      tasks: [],
      history: [],
    };
  }

  load(): WakeupState {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    if (!fs.existsSync(this.filePath)) {
      return this.defaultState();
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<WakeupState>;
      return {
        version: 1,
        enabled: Boolean(parsed.enabled),
        timeZone: parsed.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [],
      };
    } catch {
      return this.defaultState();
    }
  }

  private save(state: WakeupState): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    this.onChanged();
  }

  start(): void {
    this.stop();
    this.timer = setInterval(() => {
      void this.tick();
    }, POLL_INTERVAL_MS);
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  setGlobalEnabled(enabled: boolean): WakeupState {
    const state = this.load();
    state.enabled = enabled;
    const now = Date.now();
    if (enabled) {
      for (const task of state.tasks) {
        if (task.enabled && task.nextRunAt <= now) {
          task.nextRunAt = computeNextWakeupAt({ ...task, nextRunAt: undefined }, now);
        }
      }
    }
    this.save(state);
    return state;
  }

  saveTask(input: WakeupTaskInput): WakeupTask {
    const valid = validateWakeupTaskInput(input);
    const state = this.load();
    const now = Date.now();

    if (valid.id) {
      const idx = state.tasks.findIndex((t) => t.id === valid.id);
      if (idx >= 0) {
        const prev = state.tasks[idx];
        const updated: WakeupTask = {
          ...prev,
          ...valid,
          id: prev.id,
          updatedAt: now,
          nextRunAt: computeNextWakeupAt({ ...valid, nextRunAt: undefined }, now),
        };
        state.tasks[idx] = updated;
        this.save(state);
        return updated;
      }
    }

    const created: WakeupTask = {
      ...valid,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      nextRunAt: computeNextWakeupAt({ ...valid, nextRunAt: undefined }, now),
    };
    state.tasks.push(created);
    this.save(state);
    return created;
  }

  toggleTask(taskId: string, enabled: boolean): void {
    const state = this.load();
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) {
      return;
    }
    task.enabled = enabled;
    task.updatedAt = Date.now();
    if (enabled && task.nextRunAt <= Date.now()) {
      task.nextRunAt = computeNextWakeupAt({ ...task, nextRunAt: undefined }, Date.now());
    }
    this.save(state);
  }

  removeTask(taskId: string): void {
    const state = this.load();
    state.tasks = state.tasks.filter((t) => t.id !== taskId);
    this.save(state);
  }

  clearHistory(): void {
    const state = this.load();
    state.history = [];
    this.save(state);
  }

  async runTaskNow(taskId: string): Promise<WakeupRunRecord> {
    return this.executeTask(taskId, 'manual');
  }

  private async tick(): Promise<void> {
    const state = this.load();
    if (!state.enabled) {
      return;
    }
    const now = Date.now();
    const dueIds: string[] = [];
    let dirty = false;

    for (const task of state.tasks) {
      if (!task.enabled || this.runningTaskIds.has(task.id)) {
        continue;
      }
      if (task.nextRunAt <= now) {
        if (now - task.nextRunAt <= WAKEUP_GRACE_MS) {
          dueIds.push(task.id);
        }
        // Advance schedule immediately so overlapping polls don't double-fire
        task.nextRunAt = computeNextWakeupAt(task, now);
        dirty = true;
      }
    }

    if (dirty) {
      this.save(state);
    }

    for (const id of dueIds) {
      await this.executeTask(id, 'scheduled').catch(() => {});
    }
  }

  private async executeTask(taskId: string, trigger: 'scheduled' | 'manual'): Promise<WakeupRunRecord> {
    if (this.runningTaskIds.has(taskId)) {
      throw new Error('该定时唤醒任务正在执行中');
    }

    const state = this.load();
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) {
      throw new Error('未找到对应的唤醒任务');
    }

    this.runningTaskIds.add(taskId);
    const run: WakeupRunRecord = {
      id: crypto.randomUUID(),
      taskId: task.id,
      taskName: task.name,
      trigger,
      startedAt: Date.now(),
      status: 'running',
      results: [],
    };

    try {
      const results: WakeupAccountRunResult[] = [];
      for (const accId of task.accountIds) {
        const acc = this.accountStore.getAccount(accId);
        if (!acc) {
          results.push({ accountId: accId, email: accId, status: 'skipped', detail: '账号已移除' });
          continue;
        }
        const accResult = await this.executeForAccount(acc, task);
        results.push(accResult);
      }

      run.results = results;
      run.finishedAt = Date.now();
      const ok = results.filter((r) => r.status === 'success').length;
      const fail = results.filter((r) => r.status === 'failed').length;
      if (ok > 0 && fail === 0) {
        run.status = 'success';
      } else if (ok > 0 && fail > 0) {
        run.status = 'partial';
      } else if (fail > 0) {
        run.status = 'failed';
      } else {
        run.status = 'skipped';
      }

      const freshState = this.load();
      const targetTask = freshState.tasks.find((t) => t.id === taskId);
      if (targetTask) {
        targetTask.lastRunAt = run.finishedAt;
      }
      freshState.history = [run, ...freshState.history].slice(0, MAX_HISTORY);
      this.save(freshState);
      return run;
    } finally {
      this.runningTaskIds.delete(taskId);
    }
  }

  private async executeForAccount(acc: AccountRecord, task: WakeupTask): Promise<WakeupAccountRunResult> {
    try {
      const pools: Array<'gemini' | 'claude'> =
        task.targetPool === 'gemini'
          ? ['gemini']
          : task.targetPool === 'claude'
            ? ['claude']
            : ['gemini', 'claude'];

      const { results, updatedAccount } = await warmUpIdlePoolsForAccount(acc, {
        pools,
        force: true,
        modelOverride: task.model !== 'auto' ? task.model : undefined,
        promptOverride: task.prompt,
      });
      this.accountStore.upsertAccount(updatedAccount);

      const succeeded = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success && !r.skipped);
      if (succeeded.length > 0) {
        const refreshedAfter = await refreshAccountQuota(updatedAccount).catch(() => undefined);
        if (refreshedAfter) {
          this.accountStore.upsertAccount(refreshedAfter.updatedAccount);
        }
        return {
          accountId: acc.id,
          email: acc.email,
          status: 'success',
          detail: succeeded.map((r) => `${r.pool}(${r.model})`).join(', '),
        };
      }
      if (failed.length > 0) {
        return {
          accountId: acc.id,
          email: acc.email,
          status: 'failed',
          detail: failed.map((r) => `${r.pool}: ${r.reason}`).join('; '),
        };
      }
      return {
        accountId: acc.id,
        email: acc.email,
        status: 'skipped',
        detail: results[0]?.reason || '无可用模型池',
      };
    } catch (err) {
      return {
        accountId: acc.id,
        email: acc.email,
        status: 'failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
