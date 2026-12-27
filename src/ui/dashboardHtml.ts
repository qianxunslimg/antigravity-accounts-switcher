import * as crypto from 'crypto';
import { formatRemainingTime, summarizeAccountQuota } from '../core/quotaSummary';
import { AccountRecord, PoolSummary } from '../core/types';
import { WakeupState } from '../core/wakeupTypes';

export const GITHUB_REPO_URL = 'https://github.com/qianxunslimg/antigravity-accounts-switcher';

export interface DashboardSettingsView {
  autoRefreshMinutes: number;
  lowQuotaWarningThreshold: number;
  hotSwitchLanguageServer: boolean;
}

export interface DashboardViewModel {
  accounts: AccountRecord[];
  activeAccountId?: string;
  activeSourceLabel?: string;
  busyMessage?: string;
  settings: DashboardSettingsView;
  wakeup: WakeupState;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Restrained, high-taste palette:
 * - 5H window: refined sky/steel blue (#38bdf8)
 * - Weekly window: refined sage/emerald (#34d399)
 * - Warning (<35%): warm amber (#f59e0b)
 * - Critical (<15%): muted coral red (#f87171)
 */
function barColor(win: '5h' | 'wk', pct: number): string {
  if (pct < 15) {
    return '#f87171';
  }
  if (pct < 35) {
    return '#f59e0b';
  }
  return win === '5h' ? '#38bdf8' : '#34d399';
}

function tierKey(tier: string): 'pro' | 'team' | 'ultra' | 'free' {
  const t = tier.toUpperCase();
  if (t.includes('TEAMS') || t.includes('ENTERPRISE')) {
    return 'team';
  }
  if (t === 'ULTRA') {
    return 'ultra';
  }
  if (t === 'PRO') {
    return 'pro';
  }
  return 'free';
}

function formatClock(iso?: string): string {
  if (!iso) {
    return '';
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return '';
  }
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDateTime(unixSec?: number): string {
  if (!unixSec) {
    return '未刷新';
  }
  const d = new Date(unixSec * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderCardPool(title: string, pool: PoolSummary, nowMs: number): string {
  if (!pool.available) {
    return '';
  }
  const items: Array<{ win: '5h' | 'wk'; label: string; pct: number; reset?: string }> = [];
  if (pool.fiveHour) {
    items.push({ win: '5h', label: '5H', pct: pool.fiveHour.percentage, reset: pool.fiveHour.resetTime });
  }
  if (pool.weekly) {
    items.push({ win: 'wk', label: '周', pct: pool.weekly.percentage, reset: pool.weekly.resetTime });
  }

  const rows = items
    .map((e) => {
      const pct = Math.max(0, Math.min(100, e.pct));
      const color = barColor(e.win, pct);
      const rem = e.reset ? formatRemainingTime(e.reset, nowMs) : '未开始';
      const clk = e.reset ? ` · ${formatClock(e.reset)}` : '';
      return `
        <div class="m-row">
          <div class="m-top">
            <span class="m-win ${e.win === '5h' ? 'm-win-5h' : 'm-win-wk'}">${e.label}</span>
            <span class="m-rem">${escapeHtml(rem)}${escapeHtml(clk)}</span>
            <span class="m-pct" style="color:${color};">${pct}%</span>
          </div>
          <div class="m-track"><div class="m-fill" style="width:${pct}%;background:${color};"></div></div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="pool">
      <div class="pool-title">${escapeHtml(title)}</div>
      ${rows}
    </div>
  `;
}

function renderHeaderStat(label: string, win: '5h' | 'wk', pct: number, resetTime: string | undefined, nowMs: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const color = barColor(win, clamped);
  const rem = resetTime ? formatRemainingTime(resetTime, nowMs) : '未开始';
  return `
    <div class="h-stat">
      <div class="h-stat-top">
        <span class="h-stat-label">${escapeHtml(label)}</span>
        <span class="h-stat-pct" style="color:${color};">${clamped}%</span>
      </div>
      <div class="h-stat-track"><div class="h-stat-fill" style="width:${clamped}%;background:${color};"></div></div>
      <div class="h-stat-sub">${escapeHtml(rem)}${resetTime ? ` (${formatClock(resetTime)})` : ''}</div>
    </div>
  `;
}

const ICONS = {
  brand: `<svg viewBox="0 0 28 28" width="24" height="24" fill="none"><rect width="28" height="28" rx="7" fill="#18181b" stroke="rgba(255,255,255,0.14)"/><path d="M14 5.2L6.8 17.6l3.4-1.2 1.2 1.5 1-1.3L14 9.7l1.6 6.9 1 1.3 1.2-1.5 3.4 1.2L14 5.2z" stroke="url(#agR)" stroke-width="1.65" stroke-linejoin="round"/><circle cx="14" cy="13.4" r="1.6" fill="#38bdf8"/><ellipse cx="14" cy="21.4" rx="7.6" ry="1.8" stroke="url(#agR)" stroke-width="1.4"/><defs><linearGradient id="agR" x1="6" y1="6" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="#38bdf8"/><stop offset="1" stop-color="#34d399"/></linearGradient></defs></svg>`,
  refresh: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`,
  zap: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  import: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  github: `<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`,
  swap: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  list: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>`,
  eyeOff: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
};

export function renderDashboardHtml(vm: DashboardViewModel): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const nowMs = Date.now();

  const activeAccount = vm.activeAccountId
    ? vm.accounts.find((a) => a.id === vm.activeAccountId)
    : undefined;

  const enriched = vm.accounts.map((acc) => {
    const s = summarizeAccountQuota(acc, nowMs);
    const isActive = acc.id === activeAccount?.id;
    const tKey = tierKey(s.tierLabel);
    const g5Pct = s.isForbidden ? -1 : (s.gemini.fiveHour?.percentage ?? -1);
    const gWkPct = s.isForbidden ? -1 : (s.gemini.weekly?.percentage ?? -1);
    const c5Pct = s.isForbidden || !s.claude.available ? -1 : (s.claude.fiveHour?.percentage ?? -1);
    const g5ResetMs = s.gemini.fiveHour?.resetTime ? Date.parse(s.gemini.fiveHour.resetTime) : Infinity;
    const gWkResetMs = s.gemini.weekly?.resetTime ? Date.parse(s.gemini.weekly.resetTime) : Infinity;

    return { acc, s, isActive, tKey, g5Pct, gWkPct, c5Pct, g5ResetMs, gWkResetMs };
  });

  // Stable default order: active first, then alphabetical by email (deterministic, no jumping on refresh)
  enriched.sort((a, b) => {
    if (a.isActive !== b.isActive) {
      return a.isActive ? -1 : 1;
    }
    if (a.s.isForbidden !== b.s.isForbidden) {
      return a.s.isForbidden ? 1 : -1;
    }
    return a.acc.email.localeCompare(b.acc.email, undefined, { numeric: true, sensitivity: 'base' });
  });

  const counts = {
    all: enriched.length,
    pro: enriched.filter((x) => !x.s.isForbidden && x.tKey === 'pro').length,
    team: enriched.filter((x) => !x.s.isForbidden && x.tKey === 'team').length,
    err: enriched.filter((x) => x.s.isForbidden).length,
  };
  const enabledTaskCount = vm.wakeup.tasks.filter((t) => t.enabled).length;

  // 3-tile Bento Overview Header: Active Account | Account Overview | Next Reset & Automation
  const healthyAccounts = enriched.filter((x) => !x.s.isForbidden);
  const fullQuotaCount = healthyAccounts.filter((x) => x.g5Pct >= 95 || (x.g5Pct < 0 && x.gWkPct >= 95)).length;
  const freeCount = healthyAccounts.filter((x) => x.tKey === 'free').length;
  const ultraCount = healthyAccounts.filter((x) => x.tKey === 'ultra').length;

  const soonestResetMs = healthyAccounts
    .map((x) => Math.min(x.g5ResetMs, x.gWkResetMs))
    .reduce((min, v) => (v < min ? v : min), Infinity);
  const hasSoonestReset = Number.isFinite(soonestResetMs) && soonestResetMs > nowMs;
  const soonestIso = hasSoonestReset ? new Date(soonestResetMs).toISOString() : undefined;

  let focusCardHtml = '';
  if (enriched.length > 0) {
    const activeSum = activeAccount ? summarizeAccountQuota(activeAccount, nowMs) : undefined;
    const activeG5 = activeSum?.gemini.fiveHour?.percentage;
    const activeGWk = activeSum?.gemini.weekly?.percentage;

    const totalCnt = enriched.length;
    const breakdownParts: string[] = [];
    if (ultraCount > 0) {
      breakdownParts.push(`<span class="ov-kv">ULTRA <b style="color:#c4b5fd">${ultraCount}</b></span>`);
    }
    if (counts.pro > 0) {
      breakdownParts.push(`<span class="ov-kv">PRO <b class="c-sky">${counts.pro}</b></span>`);
    }
    if (counts.team > 0) {
      breakdownParts.push(`<span class="ov-kv">TEAMS <b class="c-sage">${counts.team}</b></span>`);
    }
    if (freeCount > 0) {
      breakdownParts.push(`<span class="ov-kv">FREE <b>${freeCount}</b></span>`);
    }
    if (counts.err > 0) {
      breakdownParts.push(`<span class="ov-kv">异常 <b class="c-coral">${counts.err}</b></span>`);
    }

    const segs: string[] = [];
    if (ultraCount + counts.pro > 0) {
      segs.push(`<span class="ov-seg" style="width:${(((ultraCount + counts.pro) / totalCnt) * 100).toFixed(1)}%;background:var(--sky)"></span>`);
    }
    if (counts.team > 0) {
      segs.push(`<span class="ov-seg" style="width:${((counts.team / totalCnt) * 100).toFixed(1)}%;background:var(--sage)"></span>`);
    }
    if (freeCount > 0) {
      segs.push(`<span class="ov-seg" style="width:${((freeCount / totalCnt) * 100).toFixed(1)}%;background:color-mix(in srgb,var(--fg) 32%,transparent)"></span>`);
    }
    if (counts.err > 0) {
      segs.push(`<span class="ov-seg" style="width:${((counts.err / totalCnt) * 100).toFixed(1)}%;background:var(--coral)"></span>`);
    }

    const autoRefreshLabel = vm.settings.autoRefreshMinutes > 0 ? `每 ${vm.settings.autoRefreshMinutes}m 刷新` : '手动刷新';
    const wakeupLabel = vm.wakeup.enabled && enabledTaskCount > 0 ? `定时唤醒 ${enabledTaskCount} 项` : '定时唤醒未开';

    focusCardHtml = `
      <section class="overview-grid">
        <div class="ov-tile ov-active">
          <div class="ov-head">
            <span class="ov-kicker"><span class="live-dot"></span>当前生效</span>
            ${activeSum ? `<span class="badge badge-${tierKey(activeSum.tierLabel)}">${escapeHtml(activeSum.tierLabel)}</span>` : ''}
          </div>
          <div class="ov-email" ${activeAccount ? `data-raw-email="${escapeHtml(activeAccount.email)}" title="${escapeHtml(activeAccount.email)}"` : ''}>
            ${activeAccount ? escapeHtml(activeAccount.email) : '未检测到生效账号'}
          </div>
          <div class="ov-sub">
            ${
              activeSum && !activeSum.isForbidden
                ? `<span class="ov-kv">5H <b class="c-sky">${activeG5 !== undefined ? `${activeG5}%` : '--'}</b></span>
                   <span class="ov-dot">·</span>
                   <span class="ov-kv">周 <b class="c-sage">${activeGWk !== undefined ? `${activeGWk}%` : '--'}</b></span>
                   <span class="ov-dot">·</span>
                   <span>${formatDateTime(activeSum.lastUpdated)}</span>`
                : activeSum?.isForbidden
                  ? '<span class="c-coral">当前账号受限，请切换其他可用账号</span>'
                  : '<span>点击卡片切换生效账号</span>'
            }
          </div>
        </div>

        <div class="ov-tile">
          <div class="ov-head">
            <span class="ov-kicker">账号总览</span>
            <span class="ov-tag">满血 ${fullQuotaCount} 个</span>
          </div>
          <div class="ov-big-row">
            <span class="ov-big">${healthyAccounts.length}</span>
            <span class="ov-clock">/ ${totalCnt} 可用</span>
          </div>
          <div class="ov-seg-bar">${segs.join('')}</div>
          <div class="ov-sub">${breakdownParts.join('<span class="ov-dot">·</span>')}</div>
        </div>

        <div class="ov-tile">
          <div class="ov-head">
            <span class="ov-kicker">最近重置</span>
            <span class="ov-tag">${escapeHtml(autoRefreshLabel)}</span>
          </div>
          <div class="ov-big-row">
            <span class="ov-big">${soonestIso ? escapeHtml(formatRemainingTime(soonestIso, nowMs)) : '待启动'}</span>
            ${soonestIso ? `<span class="ov-clock">${formatClock(soonestIso)}</span>` : ''}
          </div>
          <div class="ov-sub">
            <span>${escapeHtml(wakeupLabel)}</span>
          </div>
        </div>
      </section>
    `;
  }

  // Balanced medium cards (minmax(310px, 1fr) — neither cramped nor bloated)
  const cardsHtml =
    enriched.length === 0
      ? `<div class="empty-box">
          <div class="empty-title">暂无保存的账号</div>
          <div class="muted" style="margin-top:6px;">点击右上角「+」通过 Google OAuth 添加，或导入当前已登录的 Antigravity 账号。</div>
        </div>`
      : enriched
          .map(({ acc, s, isActive, tKey, g5Pct, gWkPct, c5Pct, g5ResetMs, gWkResetMs }) => {
            const filterGroup = s.isForbidden ? 'err' : tKey;
            const singlePoolNote =
              !s.isForbidden && !s.claude.available
                ? tKey === 'free'
                  ? '<div class="pool-note">免费版按周配额计费 · 无独立 5H / Claude 窗口</div>'
                  : '<div class="pool-note">当前套餐仅包含 Gemini 配额池</div>'
                : '';
            const bodyHtml = s.isForbidden
              ? `<div class="err-box">
                  <div class="err-text">${escapeHtml(s.forbiddenReason || '账号受限 / 无权限 (403)')}</div>
                  ${
                    s.validationUrl
                      ? `<button class="err-action" data-action="openUrl" data-url="${escapeHtml(s.validationUrl)}">去验证 ↗</button>`
                      : ''
                  }
                </div>`
              : `<div class="pools">
                  ${renderCardPool('Gemini', s.gemini, nowMs)}
                  ${s.claude.available ? renderCardPool('Claude', s.claude, nowMs) : singlePoolNote}
                </div>`;

            const metaPills = [
              s.hasDualChannel ? '<span class="badge badge-neutral">双通道</span>' : '',
              ...s.modelTags.map((t) => `<span class="badge badge-neutral">${escapeHtml(t)}</span>`),
            ]
              .filter(Boolean)
              .join('');

            return `
              <article class="card ${isActive ? 'is-active' : ''} ${s.isForbidden ? 'is-err' : ''}"
                data-filter="${filterGroup}"
                data-active="${isActive ? '1' : '0'}"
                data-err="${s.isForbidden ? '1' : '0'}"
                data-email="${escapeHtml(acc.email.toLowerCase())}"
                data-g5="${g5Pct}"
                data-gwk="${gWkPct}"
                data-c5="${c5Pct}"
                data-g5reset="${Number.isFinite(g5ResetMs) ? g5ResetMs : 9999999999999}"
                data-gwkreset="${Number.isFinite(gWkResetMs) ? gWkResetMs : 9999999999999}">
                <div class="card-head">
                  <div class="card-email-row">
                    ${isActive ? '<span class="live-dot"></span>' : ''}
                    <span class="card-email" data-raw-email="${escapeHtml(acc.email)}" title="${escapeHtml(acc.email)}">${escapeHtml(acc.email)}</span>
                  </div>
                  <div class="card-tags">
                    ${isActive ? '<span class="badge badge-active">当前</span>' : ''}
                    <span class="badge badge-${tKey}">${escapeHtml(s.tierLabel)}</span>
                    ${metaPills}
                  </div>
                </div>

                <div class="card-mid">${bodyHtml}</div>

                <div class="card-foot">
                  <span class="foot-time">${formatDateTime(s.lastUpdated)}</span>
                  <div class="icon-group">
                    ${
                      !isActive
                        ? `<button class="ic-btn" data-action="switch" data-id="${escapeHtml(acc.id)}" ${s.isForbidden ? 'disabled' : ''} title="切换到此账号">${ICONS.swap}</button>`
                        : ''
                    }
                    <button class="ic-btn" data-action="warmup" data-id="${escapeHtml(acc.id)}" ${s.isForbidden ? 'disabled' : ''} title="唤醒此账号">${ICONS.zap}</button>
                    <button class="ic-btn" data-action="refresh" data-id="${escapeHtml(acc.id)}" title="刷新配额">${ICONS.refresh}</button>
                    <button class="ic-btn ic-danger" data-action="remove" data-id="${escapeHtml(acc.id)}" title="移除账号">${ICONS.trash}</button>
                  </div>
                </div>
              </article>
            `;
          })
          .join('');

  const clientData = JSON.stringify({
    accounts: enriched.map(({ acc, s }) => ({
      id: acc.id,
      email: acc.email,
      tier: s.tierLabel,
      isForbidden: s.isForbidden,
    })),
    wakeup: vm.wakeup,
    settings: vm.settings,
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Antigravity Accounts Switcher</title>
<style>
  /* Clean, neutral, high-taste palette that blends natively with VS Code dark & light themes */
  :root {
    --bg: var(--vscode-editor-background);
    --fg: var(--vscode-editor-foreground);
    --muted: var(--vscode-descriptionForeground);
    --card: color-mix(in srgb, var(--fg) 3.5%, var(--bg));
    --card-hi: color-mix(in srgb, var(--fg) 6%, var(--bg));
    --border: color-mix(in srgb, var(--fg) 10%, transparent);
    --border-hi: color-mix(in srgb, var(--fg) 18%, transparent);
    --track: color-mix(in srgb, var(--fg) 10%, transparent);
    --sky: #38bdf8;
    --sage: #34d399;
    --coral: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 18px 24px 32px;
    font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: 13.5px;
    color: var(--fg);
    background: var(--bg);
    -webkit-font-smoothing: antialiased;
  }
  .wrap { max-width: 1360px; margin: 0 auto; }

  /* 1. Top Header — clean native bar, unified icon toolbar */
  .hdr {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding-bottom: 14px;
    margin-bottom: 16px;
    border-bottom: 1px solid var(--border);
  }
  .hdr-brand { display: flex; align-items: center; gap: 10px; }
  .hdr-title { font-size: 16px; font-weight: 700; letter-spacing: -0.015em; }
  .hdr-sub { font-size: 12px; color: var(--muted); }
  .hdr-tools { display: flex; align-items: center; gap: 3px; }
  .tb-btn {
    height: 30px;
    min-width: 30px;
    padding: 0 7px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    cursor: pointer;
    transition: background 0.12s, color 0.12s, border-color 0.12s;
  }
  .tb-btn:hover, .tb-btn.open {
    background: var(--card-hi);
    color: var(--fg);
  }
  .tb-btn.is-on {
    color: #7dd3fc;
    background: rgba(56, 189, 248, 0.1);
    border-color: rgba(56, 189, 248, 0.28);
  }
  .tb-btn.is-muted { opacity: 0.7; }
  .tb-btn.is-muted:hover { opacity: 1; }
  .tb-caret {
    width: 10px;
    height: 10px;
    opacity: 0.65;
  }
  .tb-menu-wrap { position: relative; display: inline-flex; }
  .tb-menu {
    display: none;
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 188px;
    padding: 5px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--border-hi);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
    z-index: 60;
    flex-direction: column;
    gap: 2px;
  }
  .tb-menu.open { display: flex; }
  .tb-item {
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--fg);
    font-size: 12.5px;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 9px;
    cursor: pointer;
    transition: background 0.1s;
  }
  .tb-item:hover { background: var(--card-hi); }
  .tb-item-sub {
    margin-left: auto;
    font-size: 11px;
    color: var(--muted);
  }
  .tool-sep { width: 1px; height: 18px; background: var(--border); margin: 0 3px; }

  .ic-btn {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--fg);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s, border-color 0.14s, color 0.14s;
  }
  .ic-btn:hover:not(:disabled) {
    background: var(--card-hi);
    border-color: var(--border-hi);
  }
  .ic-btn:disabled { opacity: 0.35; cursor: not-allowed; }
  .ic-danger:hover:not(:disabled) { color: var(--coral); border-color: rgba(248, 113, 113, 0.45); }

  .busy-bar {
    margin-bottom: 14px;
    padding: 9px 14px;
    border-radius: 8px;
    background: var(--card-hi);
    border: 1px solid var(--border-hi);
    font-size: 12.5px;
  }

  /* 2. 3-Tile Bento Overview Header */
  .overview-grid {
    display: grid;
    grid-template-columns: minmax(240px, 1.35fr) minmax(200px, 1fr) minmax(200px, 1fr);
    gap: 12px;
    margin-bottom: 16px;
  }
  @media (max-width: 780px) {
    .overview-grid { grid-template-columns: 1fr; }
  }
  .ov-tile {
    position: relative;
    padding: 13px 16px;
    border-radius: 12px;
    background: var(--card);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;
    overflow: hidden;
  }
  .ov-tile.ov-active {
    border-color: rgba(52, 211, 153, 0.32);
    background: linear-gradient(135deg, rgba(52, 211, 153, 0.06) 0%, var(--card) 58%);
  }
  .ov-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ov-kicker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.01em;
  }
  .ov-tag {
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--sage);
    box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.16);
    flex-shrink: 0;
  }
  .ov-email {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.015em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ov-seg-bar {
    display: flex;
    gap: 2px;
    height: 4px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--track);
  }
  .ov-seg { height: 100%; border-radius: 999px; }
  .ov-big-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .ov-big {
    font-size: 20px;
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .ov-clock {
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .ov-sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .ov-kv b { font-weight: 700; }
  .ov-dot { opacity: 0.45; }
  .c-sky { color: var(--sky); }
  .c-sage { color: var(--sage); }
  .c-coral { color: var(--coral); }

  /* 3. Filter / Sort / View Bar */
  .ctrl-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    margin-bottom: 14px;
  }
  .seg {
    display: inline-flex;
    padding: 3px;
    border-radius: 8px;
    background: var(--card);
    border: 1px solid var(--border);
    gap: 2px;
  }
  .seg-btn {
    border: none;
    background: transparent;
    color: var(--muted);
    padding: 5px 11px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.active {
    background: var(--bg);
    color: var(--fg);
    font-weight: 600;
    border: 1px solid var(--border);
  }
  .ctrl-right { display: flex; align-items: center; gap: 8px; }
  .sort-sel {
    height: 31px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--fg);
    font-size: 12.5px;
  }

  /* 4. Balanced Medium Cards (not cramped, not bloated) */
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
    gap: 14px;
  }
  .cards.list-mode {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 15px 16px 12px;
    display: flex;
    flex-direction: column;
    gap: 13px;
    transition: border-color 0.15s, background 0.15s;
  }
  .card-mid {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
  }
  .card:hover {
    border-color: var(--border-hi);
    background: var(--card-hi);
  }
  .card.is-active {
    border-color: rgba(52, 211, 153, 0.45);
  }
  .card.is-err { opacity: 0.72; }
  .card.hidden { display: none; }

  .cards.list-mode .card {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    padding: 12px 16px;
    gap: 16px;
  }
  .cards.list-mode .card-head { width: 250px; flex-shrink: 0; }
  .cards.list-mode .card-mid { flex: 1; min-width: 280px; }
  .cards.list-mode .pools { flex-direction: row; gap: 16px; }
  .cards.list-mode .pool { flex: 1; border-top: none; padding-top: 0; }
  .cards.list-mode .card-foot { border-top: none; padding-top: 0; flex-shrink: 0; }
  .cards.list-mode .foot-time { display: none; }

  .card-email-row { display: flex; align-items: center; gap: 7px; margin-bottom: 7px; }
  .card-email {
    font-size: 14px;
    font-weight: 700;
    letter-spacing: -0.01em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .card-tags { display: flex; flex-wrap: wrap; gap: 5px; }
  .badge {
    display: inline-block;
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 5px;
    line-height: 15px;
  }
  .badge-active { background: rgba(52, 211, 153, 0.16); color: #34d399; }
  .badge-pro { background: rgba(56, 189, 248, 0.15); color: #7dd3fc; }
  .badge-team { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .badge-ultra { background: rgba(167, 139, 250, 0.18); color: #c4b5fd; }
  .badge-free { background: color-mix(in srgb, var(--fg) 8%, transparent); color: var(--muted); }
  .badge-neutral { background: color-mix(in srgb, var(--fg) 6%, transparent); color: var(--muted); font-weight: 500; }

  .pools { display: flex; flex-direction: column; gap: 11px; }
  .pool + .pool { padding-top: 10px; border-top: 1px solid var(--border); }
  .pool-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    margin-bottom: 6px;
  }
  .m-row { display: flex; flex-direction: column; gap: 4px; margin-bottom: 7px; }
  .m-row:last-child { margin-bottom: 0; }
  .m-top {
    display: flex;
    align-items: center;
    gap: 8px;
    font-variant-numeric: tabular-nums;
  }
  .m-win {
    font-size: 10.5px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 4px;
    min-width: 28px;
    text-align: center;
  }
  .m-win-5h { background: rgba(56, 189, 248, 0.14); color: #7dd3fc; }
  .m-win-wk { background: rgba(52, 211, 153, 0.14); color: #6ee7b7; }
  .m-rem { font-size: 11.5px; color: var(--muted); flex: 1; }
  .m-pct { font-size: 13.5px; font-weight: 700; }
  .m-track { height: 6px; border-radius: 999px; background: var(--track); overflow: hidden; }
  .m-fill { height: 100%; border-radius: 999px; transition: width 0.25s ease; }

  .pool-note {
    padding: 8px 10px;
    border-radius: 7px;
    background: color-mix(in srgb, var(--fg) 3%, transparent);
    border: 1px dashed var(--border);
    color: var(--muted);
    font-size: 11.5px;
    margin-top: 2px;
  }
  .cards.list-mode .pool-note { display: none; }

  .err-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(248, 113, 113, 0.1);
    border: 1px solid rgba(248, 113, 113, 0.28);
    color: #fca5a5;
    font-size: 12px;
  }
  .err-text { flex: 1; min-width: 0; word-break: break-word; }
  .err-action {
    flex-shrink: 0;
    padding: 4px 9px;
    border-radius: 6px;
    border: 1px solid rgba(252, 165, 165, 0.45);
    background: rgba(248, 113, 113, 0.16);
    color: #fecaca;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .err-action:hover { background: rgba(248, 113, 113, 0.28); }

  .card-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }
  .foot-time { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .icon-group { display: flex; align-items: center; gap: 5px; }

  /* Modals */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 60;
    padding: 16px;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    width: 100%;
    max-width: 620px;
    max-height: 86vh;
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--border-hi);
    border-radius: 14px;
    padding: 20px 22px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
  }
  .modal-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-bottom: 12px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--border);
  }
  .modal-title { font-size: 15px; font-weight: 700; }
  .m-btn {
    height: 30px;
    padding: 0 12px;
    border-radius: 7px;
    border: 1px solid var(--border-hi);
    background: var(--card);
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .m-btn:hover { background: var(--card-hi); }
  .m-btn-primary {
    background: var(--vscode-button-background, #0e639c);
    border-color: transparent;
    color: var(--vscode-button-foreground, #fff);
    font-weight: 600;
  }
  .m-btn-danger:hover { color: var(--coral); border-color: rgba(248, 113, 113, 0.45); }

  .tabs { display: flex; gap: 6px; margin-bottom: 14px; }
  .tab {
    padding: 6px 12px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .tab.active {
    background: var(--vscode-button-background, #0e639c);
    border-color: transparent;
    color: var(--vscode-button-foreground, #fff);
  }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 12.5px; font-weight: 600; margin-bottom: 5px; }
  .field-hint { font-size: 11.5px; color: var(--muted); margin-top: 3px; }
  .input, .select {
    width: 100%;
    padding: 7px 10px;
    border-radius: 7px;
    border: 1px solid var(--border-hi);
    background: var(--card);
    color: var(--fg);
    font-size: 13px;
  }
  .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .day-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-hi);
    background: var(--card);
    color: var(--muted);
    font-size: 12px;
    cursor: pointer;
    user-select: none;
  }
  .chip.selected { background: rgba(56, 189, 248, 0.16); border-color: rgba(56, 189, 248, 0.5); color: #7dd3fc; font-weight: 600; }
  .acc-check-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; }
  .link-btn { border: none; background: transparent; color: var(--sky); font-size: 12px; cursor: pointer; padding: 0 4px; }
  .acc-check-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 160px;
    overflow-y: auto;
    padding: 9px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--card);
  }
  .acc-check-item { display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer; }
  .task-item, .hist-item {
    padding: 11px 13px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--card);
    margin-bottom: 8px;
  }
  .task-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 5px; }
  .switch-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 11px 13px;
    border-radius: 9px;
    background: var(--card);
    border: 1px solid var(--border);
    margin-bottom: 12px;
  }
  .muted { color: var(--muted); font-size: 12px; }
  .empty-box {
    text-align: center;
    padding: 36px 20px;
    border: 1px dashed var(--border-hi);
    border-radius: 12px;
  }
  .empty-title { font-weight: 700; font-size: 15px; }
</style>
</head>
<body>
<div class="wrap">
  <header class="hdr">
    <div class="hdr-brand">
      ${ICONS.brand}
      <span class="hdr-title">Antigravity Accounts Switcher</span>
      <span class="hdr-sub">${counts.all - counts.err} 可用${counts.err > 0 ? ` · ${counts.err} 异常` : ''}</span>
    </div>
    <div class="hdr-tools">
      <button class="tb-btn" data-action="refreshAll" title="刷新全部配额">${ICONS.refresh}</button>

      <div class="tb-menu-wrap">
        <button class="tb-btn" data-menu="wakeupMenu" title="唤醒账号 / 定时唤醒">
          ${ICONS.zap}
          <svg class="tb-caret" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 4.5 6 7.5 9 4.5"/></svg>
        </button>
        <div class="tb-menu" id="wakeupMenu">
          <button class="tb-item" data-action="warmupAll">${ICONS.zap}<span>立即唤醒全部</span></button>
          <button class="tb-item" id="openWakeupBtn">${ICONS.clock}<span>定时唤醒管理</span>${vm.wakeup.enabled && enabledTaskCount > 0 ? `<span class="tb-item-sub">${enabledTaskCount} 项</span>` : ''}</button>
        </div>
      </div>

      <div class="tb-menu-wrap">
        <button class="tb-btn" data-menu="addMenu" title="添加或导入账号">
          ${ICONS.plus}
          <svg class="tb-caret" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 4.5 6 7.5 9 4.5"/></svg>
        </button>
        <div class="tb-menu" id="addMenu">
          <button class="tb-item" data-action="addOAuth">${ICONS.plus}<span>Google OAuth 登录</span></button>
          <button class="tb-item" data-action="importCurrent">${ICONS.import}<span>导入当前 Antigravity 账号</span></button>
        </div>
      </div>

      <span class="tool-sep"></span>

      <button class="tb-btn" id="togglePrivacyBtn" title="隐藏敏感信息（邮箱脱敏）">${ICONS.eye}</button>
      <button class="tb-btn" id="openSettingsBtn" title="设置">${ICONS.settings}</button>
      <button class="tb-btn is-muted" data-action="openGithub" title="GitHub 仓库">${ICONS.github}</button>
    </div>
  </header>

  ${vm.busyMessage ? `<div class="busy-bar">⏳ ${escapeHtml(vm.busyMessage)}</div>` : ''}

  ${focusCardHtml}

  ${
    enriched.length > 0
      ? `<div class="ctrl-bar">
          <div class="seg" id="filterSeg">
            <button class="seg-btn active" data-f="all">全部 (${counts.all})</button>
            ${counts.pro > 0 ? `<button class="seg-btn" data-f="pro">PRO (${counts.pro})</button>` : ''}
            ${counts.team > 0 ? `<button class="seg-btn" data-f="team">TEAMS (${counts.team})</button>` : ''}
            ${counts.err > 0 ? `<button class="seg-btn" data-f="err">异常 (${counts.err})</button>` : ''}
          </div>
          <div class="ctrl-right">
            <select class="sort-sel" id="sortSelect" title="排序方式">
              <option value="email">按邮箱名称 (A→Z)</option>
              <option value="g5">按 Gemini 5H 余量 (高→低)</option>
              <option value="gwk">按 Gemini 周余量 (高→低)</option>
              <option value="c5">按 Claude 5H 余量 (高→低)</option>
              <option value="g5reset">按 Gemini 5H 最快重置</option>
              <option value="gwkreset">按 Gemini 周最快重置</option>
            </select>
            <div class="seg" id="viewSeg">
              <button class="seg-btn active" data-v="grid" title="卡片视图">${ICONS.grid}</button>
              <button class="seg-btn" data-v="list" title="列表视图">${ICONS.list}</button>
            </div>
          </div>
        </div>`
      : ''
  }

  <section class="cards" id="cardsContainer">${cardsHtml}</section>
</div>

<!-- 定时唤醒弹窗 -->
<div class="modal-backdrop" id="wakeupModal">
  <div class="modal">
    <div class="modal-head">
      <div class="modal-title">定时唤醒</div>
      <button class="m-btn" data-close="wakeupModal">关闭</button>
    </div>

    <div class="switch-row">
      <div>
        <div style="font-weight:600;">启用定时唤醒</div>
        <div class="muted">按指定时间或固定间隔自动给勾选的账号发一条最小请求（失败自动重试），提前开启 5H / 每周倒计时</div>
      </div>
      <input type="checkbox" id="wakeupGlobalToggle" style="width:17px;height:17px;cursor:pointer;" />
    </div>

    <div class="tabs">
      <button class="tab active" data-wtab="tasks">任务列表</button>
      <button class="tab" data-wtab="edit">+ 新建 / 编辑任务</button>
      <button class="tab" data-wtab="history">执行历史</button>
    </div>

    <div id="wtab-tasks"></div>

    <div id="wtab-edit" style="display:none;">
      <input type="hidden" id="wf-id" />
      <div class="row-2">
        <div class="field">
          <label>任务名称</label>
          <input class="input" id="wf-name" placeholder="例如：早晨 6:15 唤醒主力号" />
        </div>
        <div class="field">
          <label>唤醒范围</label>
          <select class="select" id="wf-pool">
            <option value="both">Gemini + Claude 全部可用池</option>
            <option value="gemini">仅唤醒 Gemini</option>
            <option value="claude">仅唤醒 Claude</option>
          </select>
        </div>
      </div>

      <div class="row-2">
        <div class="field">
          <label>调度模式</label>
          <select class="select" id="wf-mode">
            <option value="calendar">按时间 &amp; 星期</option>
            <option value="interval">按固定间隔循环</option>
          </select>
        </div>
        <div class="field" id="wf-time-wrap">
          <label>执行时间 (HH:MM)</label>
          <input class="input" id="wf-time" type="time" value="06:15" />
        </div>
        <div class="field" id="wf-interval-wrap" style="display:none;">
          <label>间隔周期（分钟，例如 305 = 5小时5分）</label>
          <input class="input" id="wf-interval" type="number" min="1" max="10080" value="305" />
        </div>
      </div>

      <div class="field" id="wf-days-wrap">
        <label>执行星期</label>
        <div class="day-chips" id="wf-days"></div>
      </div>

      <div class="field">
        <div class="acc-check-head">
          <label style="margin:0;">选择目标账号</label>
          <div>
            <button type="button" class="link-btn" id="wf-select-all">全选</button>
            <button type="button" class="link-btn" id="wf-select-none">全不选</button>
          </div>
        </div>
        <div class="acc-check-list" id="wf-accounts"></div>
      </div>

      <div class="row-2">
        <div class="field">
          <label>模型（默认 auto 自动选最轻量模型）</label>
          <input class="input" id="wf-model" value="auto" />
        </div>
        <div class="field">
          <label>唤醒提示词</label>
          <input class="input" id="wf-prompt" value="Reply with OK." />
        </div>
      </div>

      <div id="wf-error" style="color:#f87171;font-size:12px;margin-bottom:8px;"></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="m-btn" id="wf-cancel">取消</button>
        <button class="m-btn m-btn-primary" id="wf-save">保存任务</button>
      </div>
    </div>

    <div id="wtab-history" style="display:none;"></div>
  </div>
</div>

<!-- 设置弹窗 -->
<div class="modal-backdrop" id="settingsModal">
  <div class="modal" style="max-width:460px;">
    <div class="modal-head">
      <div class="modal-title">设置</div>
      <button class="m-btn" data-close="settingsModal">关闭</button>
    </div>

    <div class="field">
      <label>配额自动刷新周期（分钟）</label>
      <input class="input" id="st-refresh" type="number" min="0" max="60" />
      <div class="field-hint">设为 0 关闭后台自动刷新；推荐 5 或 10 分钟。</div>
    </div>

    <div class="field">
      <label>低配额提醒阈值（%）</label>
      <input class="input" id="st-threshold" type="number" min="0" max="90" />
      <div class="field-hint">当前账号 5H 或周配额低于该值时，状态栏高亮提醒。</div>
    </div>

    <div class="switch-row">
      <div>
        <div style="font-weight:600;">切号后自动重载后台语言服务</div>
        <div class="muted">手动切换账号后原地重载后台服务使新账号立刻生效，无需关闭编辑器窗口</div>
      </div>
      <input type="checkbox" id="st-hotswitch" style="width:17px;height:17px;cursor:pointer;" />
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;">
      <button class="link-btn" data-action="openGithub">GitHub 开源仓库 ↗</button>
      <div style="display:flex;gap:8px;">
        <button class="m-btn" data-close="settingsModal">取消</button>
        <button class="m-btn m-btn-primary" id="st-save">保存设置</button>
      </div>
    </div>
  </div>
</div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const STATE = ${clientData};
  const DAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  let selectedDays = [0, 1, 2, 3, 4, 5, 6];

  function fmtDate(ms) {
    if (!ms) return '从未';
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // Persist filter, sort, view mode, and privacy mask across webview re-renders
  const EYE_OPEN_SVG = ${JSON.stringify(ICONS.eye)};
  const EYE_OFF_SVG = ${JSON.stringify(ICONS.eyeOff)};
  const savedUi = vscode.getState() || {};
  let currentFilter = savedUi.filter || 'all';
  let currentSort = savedUi.sort || 'email';
  let currentView = savedUi.view || 'grid';
  let privacyHidden = Boolean(savedUi.privacy);

  function maskEmail(email) {
    const str = String(email || '');
    const parts = str.split('@');
    if (parts.length !== 2) return '***';
    const local = parts[0];
    const domain = parts[1];
    const maskedLocal = local.length <= 2 ? (local[0] || '*') + '*' : local.slice(0, 2) + '***' + (local.length >= 5 ? local.slice(-1) : '');
    const dParts = domain.split('.');
    const dHead = dParts[0] || '';
    const maskedDomain = (dHead.length <= 2 ? (dHead[0] || '*') + '*' : dHead.slice(0, 2) + '***') + (dParts.length > 1 ? '.' + dParts.slice(1).join('.') : '');
    return maskedLocal + '@' + maskedDomain;
  }

  function displayEmail(email) {
    return privacyHidden ? maskEmail(email) : String(email || '');
  }

  function persistUi() {
    vscode.setState({ filter: currentFilter, sort: currentSort, view: currentView, privacy: privacyHidden });
  }

  function applyPrivacy() {
    const btn = document.getElementById('togglePrivacyBtn');
    if (btn) {
      btn.innerHTML = privacyHidden ? EYE_OFF_SVG : EYE_OPEN_SVG;
      btn.title = privacyHidden ? '已隐藏敏感信息（点击显示邮箱）' : '隐藏敏感信息（邮箱脱敏）';
      btn.classList.toggle('is-on', privacyHidden);
    }
    document.querySelectorAll('[data-raw-email]').forEach((el) => {
      const raw = el.getAttribute('data-raw-email') || '';
      const shown = displayEmail(raw);
      el.textContent = shown;
      el.setAttribute('title', shown);
    });
  }

  function closeAllMenus() {
    document.querySelectorAll('.tb-menu.open').forEach((m) => m.classList.remove('open'));
    document.querySelectorAll('[data-menu].open').forEach((b) => b.classList.remove('open'));
  }

  function applyFilter() {
    const seg = document.getElementById('filterSeg');
    if (seg) {
      let hasActive = false;
      seg.querySelectorAll('.seg-btn').forEach((x) => {
        const match = x.getAttribute('data-f') === currentFilter;
        x.classList.toggle('active', match);
        if (match) hasActive = true;
      });
      if (!hasActive) {
        currentFilter = 'all';
        const first = seg.querySelector('[data-f="all"]');
        if (first) first.classList.add('active');
      }
    }
    document.querySelectorAll('#cardsContainer .card').forEach((card) => {
      card.classList.toggle('hidden', !(currentFilter === 'all' || card.getAttribute('data-filter') === currentFilter));
    });
  }

  function applySort() {
    const sel = document.getElementById('sortSelect');
    if (sel) sel.value = currentSort;
    const box = document.getElementById('cardsContainer');
    if (!box) return;
    const cards = Array.from(box.querySelectorAll('.card'));
    cards.sort((a, b) => {
      const aAct = Number(a.getAttribute('data-active'));
      const bAct = Number(b.getAttribute('data-active'));
      if (aAct !== bAct) return bAct - aAct;
      const aErr = Number(a.getAttribute('data-err'));
      const bErr = Number(b.getAttribute('data-err'));
      if (aErr !== bErr) return aErr - bErr;
      const aEmail = a.getAttribute('data-email') || '';
      const bEmail = b.getAttribute('data-email') || '';
      if (currentSort === 'email') {
        return aEmail.localeCompare(bEmail, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (currentSort === 'g5' || currentSort === 'gwk' || currentSort === 'c5') {
        const diff = Number(b.getAttribute('data-' + currentSort)) - Number(a.getAttribute('data-' + currentSort));
        return diff !== 0 ? diff : aEmail.localeCompare(bEmail, undefined, { numeric: true });
      }
      if (currentSort === 'g5reset' || currentSort === 'gwkreset') {
        const diff = Number(a.getAttribute('data-' + currentSort)) - Number(b.getAttribute('data-' + currentSort));
        return diff !== 0 ? diff : aEmail.localeCompare(bEmail, undefined, { numeric: true });
      }
      return 0;
    });
    cards.forEach((c) => box.appendChild(c));
  }

  function applyView() {
    const seg = document.getElementById('viewSeg');
    if (seg) {
      seg.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('active', x.getAttribute('data-v') === currentView));
    }
    const box = document.getElementById('cardsContainer');
    if (box) box.classList.toggle('list-mode', currentView === 'list');
  }

  const filterSeg = document.getElementById('filterSeg');
  if (filterSeg) {
    filterSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-f]');
      if (!b) return;
      currentFilter = b.getAttribute('data-f') || 'all';
      persistUi();
      applyFilter();
    });
  }

  const sortSel = document.getElementById('sortSelect');
  if (sortSel) {
    sortSel.addEventListener('change', () => {
      currentSort = sortSel.value;
      persistUi();
      applySort();
    });
  }

  const viewSeg = document.getElementById('viewSeg');
  if (viewSeg) {
    viewSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      currentView = b.getAttribute('data-v') || 'grid';
      persistUi();
      applyView();
    });
  }

  // Restore persisted UI state immediately on every render
  applyView();
  applySort();
  applyFilter();
  applyPrivacy();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllMenus();
    }
  });

  document.addEventListener('click', (e) => {
    const menuBtn = e.target.closest('button[data-menu]');
    if (menuBtn) {
      const menuId = menuBtn.getAttribute('data-menu');
      const menu = menuId ? document.getElementById(menuId) : null;
      const wasOpen = menu && menu.classList.contains('open');
      closeAllMenus();
      if (menu && !wasOpen) {
        menu.classList.add('open');
        menuBtn.classList.add('open');
      }
      return;
    }
    if (!e.target.closest('.tb-menu-wrap')) {
      closeAllMenus();
    }
    const closeEl = e.target.closest('[data-close]');
    if (closeEl) {
      document.getElementById(closeEl.getAttribute('data-close')).classList.remove('open');
      return;
    }
    const wtab = e.target.closest('[data-wtab]');
    if (wtab) {
      switchWakeupTab(wtab.getAttribute('data-wtab'));
      return;
    }
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.disabled) return;
    closeAllMenus();
    vscode.postMessage({
      type: btn.getAttribute('data-action'),
      id: btn.getAttribute('data-id') || undefined,
      url: btn.getAttribute('data-url') || undefined
    });
  });

  document.getElementById('togglePrivacyBtn').addEventListener('click', () => {
    privacyHidden = !privacyHidden;
    persistUi();
    applyPrivacy();
  });

  document.getElementById('openWakeupBtn').addEventListener('click', () => {
    closeAllMenus();
    renderWakeupModal();
    document.getElementById('wakeupModal').classList.add('open');
  });

  document.getElementById('openSettingsBtn').addEventListener('click', () => {
    document.getElementById('st-refresh').value = String(STATE.settings.autoRefreshMinutes);
    document.getElementById('st-threshold').value = String(STATE.settings.lowQuotaWarningThreshold);
    document.getElementById('st-hotswitch').checked = Boolean(STATE.settings.hotSwitchLanguageServer);
    document.getElementById('settingsModal').classList.add('open');
  });

  document.getElementById('st-save').addEventListener('click', () => {
    const autoRefreshMinutes = Math.max(0, Math.min(60, Number(document.getElementById('st-refresh').value) || 0));
    const lowQuotaWarningThreshold = Math.max(0, Math.min(90, Number(document.getElementById('st-threshold').value) || 0));
    const hotSwitchLanguageServer = document.getElementById('st-hotswitch').checked;
    vscode.postMessage({
      type: 'saveSettings',
      settings: { autoRefreshMinutes, lowQuotaWarningThreshold, hotSwitchLanguageServer }
    });
    document.getElementById('settingsModal').classList.remove('open');
  });

  document.getElementById('wakeupGlobalToggle').addEventListener('change', (e) => {
    vscode.postMessage({ type: 'wakeupToggleGlobal', enabled: e.target.checked });
  });

  document.getElementById('wf-mode').addEventListener('change', () => updateScheduleModeVisibility());
  document.getElementById('wf-select-all').addEventListener('click', () => {
    document.querySelectorAll('.wf-acc-cb').forEach((cb) => { cb.checked = true; });
  });
  document.getElementById('wf-select-none').addEventListener('click', () => {
    document.querySelectorAll('.wf-acc-cb').forEach((cb) => { cb.checked = false; });
  });

  function updateScheduleModeVisibility() {
    const mode = document.getElementById('wf-mode').value;
    document.getElementById('wf-time-wrap').style.display = mode === 'calendar' ? '' : 'none';
    document.getElementById('wf-days-wrap').style.display = mode === 'calendar' ? '' : 'none';
    document.getElementById('wf-interval-wrap').style.display = mode === 'interval' ? '' : 'none';
  }

  function switchWakeupTab(name) {
    document.querySelectorAll('[data-wtab]').forEach((el) => {
      el.classList.toggle('active', el.getAttribute('data-wtab') === name);
    });
    ['tasks', 'edit', 'history'].forEach((t) => {
      document.getElementById('wtab-' + t).style.display = t === name ? '' : 'none';
    });
    if (name === 'edit' && !document.getElementById('wf-id').value) {
      loadTaskIntoForm(null);
    }
  }

  function renderDayChips() {
    const wrap = document.getElementById('wf-days');
    wrap.innerHTML = DAY_NAMES.map((label, idx) =>
      '<span class="chip ' + (selectedDays.includes(idx) ? 'selected' : '') + '" data-day="' + idx + '">' + label + '</span>'
    ).join('');
    wrap.querySelectorAll('.chip').forEach((el) => {
      el.addEventListener('click', () => {
        const d = Number(el.getAttribute('data-day'));
        selectedDays = selectedDays.includes(d)
          ? selectedDays.filter((x) => x !== d)
          : [...selectedDays, d].sort((a, b) => a - b);
        renderDayChips();
      });
    });
  }

  function renderAccountCheckboxes(checkedIds) {
    const wrap = document.getElementById('wf-accounts');
    const usable = STATE.accounts.filter((a) => !a.isForbidden);
    if (usable.length === 0) {
      wrap.innerHTML = '<div class="muted">暂无可用账号</div>';
      return;
    }
    wrap.innerHTML = usable.map((a) => {
      const checked = checkedIds.includes(a.id) ? 'checked' : '';
      return '<label class="acc-check-item"><input type="checkbox" class="wf-acc-cb" value="' + esc(a.id) + '" ' + checked + ' /> <span>' + esc(displayEmail(a.email)) + '</span> <span class="muted">(' + esc(a.tier) + ')</span></label>';
    }).join('');
  }

  function loadTaskIntoForm(task) {
    document.getElementById('wf-error').textContent = '';
    if (!task) {
      document.getElementById('wf-id').value = '';
      document.getElementById('wf-name').value = '每日早间自动唤醒';
      document.getElementById('wf-pool').value = 'both';
      document.getElementById('wf-mode').value = 'calendar';
      document.getElementById('wf-time').value = '06:15';
      document.getElementById('wf-interval').value = '305';
      document.getElementById('wf-model').value = 'auto';
      document.getElementById('wf-prompt').value = 'Reply with OK.';
      selectedDays = [0, 1, 2, 3, 4, 5, 6];
      renderAccountCheckboxes(STATE.accounts.filter((a) => !a.isForbidden).map((a) => a.id));
    } else {
      document.getElementById('wf-id').value = task.id;
      document.getElementById('wf-name').value = task.name;
      document.getElementById('wf-pool').value = (task.targetPool === 'gemini' || task.targetPool === 'claude') ? task.targetPool : 'both';
      document.getElementById('wf-mode').value = task.scheduleMode || 'calendar';
      document.getElementById('wf-time').value = task.time || '06:15';
      document.getElementById('wf-interval').value = String(task.intervalMinutes || 305);
      document.getElementById('wf-model').value = task.model || 'auto';
      document.getElementById('wf-prompt').value = task.prompt || 'Reply with OK.';
      selectedDays = Array.isArray(task.days) ? [...task.days] : [0, 1, 2, 3, 4, 5, 6];
      renderAccountCheckboxes(task.accountIds || []);
    }
    renderDayChips();
    updateScheduleModeVisibility();
  }

  document.getElementById('wf-cancel').addEventListener('click', () => {
    document.getElementById('wf-id').value = '';
    switchWakeupTab('tasks');
  });

  document.getElementById('wf-save').addEventListener('click', () => {
    const accountIds = Array.from(document.querySelectorAll('.wf-acc-cb:checked')).map((el) => el.value);
    const mode = document.getElementById('wf-mode').value;
    const name = document.getElementById('wf-name').value.trim();
    if (!name) { document.getElementById('wf-error').textContent = '请输入任务名称'; return; }
    if (accountIds.length === 0) { document.getElementById('wf-error').textContent = '请至少勾选一个目标账号'; return; }
    if (mode === 'calendar' && selectedDays.length === 0) { document.getElementById('wf-error').textContent = '请至少选择一个执行星期'; return; }
    vscode.postMessage({
      type: 'wakeupSaveTask',
      task: {
        id: document.getElementById('wf-id').value || undefined,
        name,
        enabled: true,
        accountIds,
        scheduleMode: mode,
        time: document.getElementById('wf-time').value || '06:15',
        days: selectedDays,
        intervalMinutes: mode === 'interval' ? Number(document.getElementById('wf-interval').value) || 305 : undefined,
        targetPool: document.getElementById('wf-pool').value,
        model: document.getElementById('wf-model').value.trim() || 'auto',
        prompt: document.getElementById('wf-prompt').value.trim() || 'Reply with OK.'
      }
    });
    document.getElementById('wakeupModal').classList.remove('open');
  });

  function renderWakeupModal() {
    document.getElementById('wakeupGlobalToggle').checked = Boolean(STATE.wakeup.enabled);
    const tasksWrap = document.getElementById('wtab-tasks');
    const tasks = STATE.wakeup.tasks || [];
    if (tasks.length === 0) {
      tasksWrap.innerHTML = '<div class="empty-box"><div class="empty-title">还没有定时唤醒任务</div><div class="muted" style="margin-top:6px;">点击「+ 新建 / 编辑任务」，选择账号与触发时间即可自动唤醒。</div></div>';
    } else {
      const poolText = { both: '全部可用池', gemini: '仅 Gemini', claude: '仅 Claude' };
      tasksWrap.innerHTML = tasks.map((t) => {
        const sched = t.scheduleMode === 'interval'
          ? '每 ' + t.intervalMinutes + ' 分钟循环'
          : t.time + ' · ' + (t.days.length === 7 ? '每天' : t.days.map((d) => DAY_NAMES[d]).join('/'));
        return '<div class="task-item">' +
          '<div class="task-top">' +
            '<div><strong>' + esc(t.name) + '</strong> <span class="badge ' + (t.enabled ? 'badge-team' : 'badge-free') + '" style="margin-left:6px;">' + (t.enabled ? '启用中' : '已暂停') + '</span></div>' +
            '<div style="display:flex;gap:6px;">' +
              '<button class="m-btn m-btn-primary" data-wrun="' + esc(t.id) + '">立即执行</button>' +
              '<button class="m-btn" data-wedit="' + esc(t.id) + '">编辑</button>' +
              '<button class="m-btn" data-wtoggle="' + esc(t.id) + '" data-wen="' + (!t.enabled) + '">' + (t.enabled ? '暂停' : '启用') + '</button>' +
              '<button class="m-btn m-btn-danger" data-wdel="' + esc(t.id) + '">删除</button>' +
            '</div>' +
          '</div>' +
          '<div class="muted">' + esc(sched) + ' · ' + esc(poolText[t.targetPool] || '全部可用池') + ' · ' + t.accountIds.length + ' 个账号 · 下次：' + fmtDate(t.nextRunAt) + '</div>' +
        '</div>';
      }).join('');

      tasksWrap.querySelectorAll('[data-wrun]').forEach((b) => b.addEventListener('click', () => {
        vscode.postMessage({ type: 'wakeupRunTask', id: b.getAttribute('data-wrun') });
        document.getElementById('wakeupModal').classList.remove('open');
      }));
      tasksWrap.querySelectorAll('[data-wedit]').forEach((b) => b.addEventListener('click', () => {
        const found = tasks.find((x) => x.id === b.getAttribute('data-wedit'));
        loadTaskIntoForm(found || null);
        switchWakeupTab('edit');
      }));
      tasksWrap.querySelectorAll('[data-wtoggle]').forEach((b) => b.addEventListener('click', () => {
        vscode.postMessage({ type: 'wakeupToggleTask', id: b.getAttribute('data-wtoggle'), enabled: b.getAttribute('data-wen') === 'true' });
      }));
      tasksWrap.querySelectorAll('[data-wdel]').forEach((b) => b.addEventListener('click', () => {
        vscode.postMessage({ type: 'wakeupDeleteTask', id: b.getAttribute('data-wdel') });
      }));
    }

    const histWrap = document.getElementById('wtab-history');
    const history = STATE.wakeup.history || [];
    if (history.length === 0) {
      histWrap.innerHTML = '<div class="muted" style="text-align:center;padding:26px;">暂无执行记录</div>';
    } else {
      histWrap.innerHTML = '<div style="display:flex;justify-content:flex-end;margin-bottom:10px;"><button class="m-btn" id="clearHistBtn">清空记录</button></div>' +
        history.map((h) => {
          const detail = (h.results || []).map((r) => esc(displayEmail(r.email)) + ' · ' + esc(r.status) + ' (' + esc(r.detail) + ')').join('<br/>');
          return '<div class="hist-item">' +
            '<div class="task-top"><strong>' + esc(h.taskName) + '</strong><span class="muted">' + (h.trigger === 'manual' ? '手动' : '定时') + ' · ' + fmtDate(h.startedAt) + ' · ' + esc(h.status) + '</span></div>' +
            '<div class="muted" style="font-size:12px;">' + detail + '</div>' +
          '</div>';
        }).join('');
      const clr = document.getElementById('clearHistBtn');
      if (clr) clr.addEventListener('click', () => vscode.postMessage({ type: 'wakeupClearHistory' }));
    }
  }
</script>
</body>
</html>`;
}
