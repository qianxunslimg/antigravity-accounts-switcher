export type WakeupScheduleMode = 'calendar' | 'interval';
export type WakeupTargetPool = 'both' | 'gemini' | 'claude';

export interface WakeupTaskInput {
  id?: string;
  name: string;
  enabled: boolean;
  accountIds: string[];
  scheduleMode: WakeupScheduleMode;
  time: string; // HH:MM (for calendar)
  days: number[]; // 0=Sun..6=Sat (for calendar)
  intervalMinutes?: number; // 1..10080 (for interval)
  targetPool: WakeupTargetPool;
  model: string; // 'auto' or explicit model id
  prompt: string;
}

export interface WakeupTask extends WakeupTaskInput {
  id: string;
  createdAt: number;
  updatedAt: number;
  nextRunAt: number;
  lastRunAt?: number;
}

export type WakeupRunStatus = 'running' | 'success' | 'partial' | 'failed' | 'skipped';

export interface WakeupAccountRunResult {
  accountId: string;
  email: string;
  status: 'success' | 'failed' | 'skipped';
  detail: string;
}

export interface WakeupRunRecord {
  id: string;
  taskId: string;
  taskName: string;
  trigger: 'scheduled' | 'manual';
  startedAt: number;
  finishedAt?: number;
  status: WakeupRunStatus;
  results: WakeupAccountRunResult[];
}

export interface WakeupState {
  version: 1;
  enabled: boolean;
  timeZone: string;
  tasks: WakeupTask[];
  history: WakeupRunRecord[];
}

export const DEFAULT_WAKEUP_PROMPT = 'Reply with OK.';
export const WAKEUP_GRACE_MS = 5 * 60_000;
