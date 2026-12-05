import { AgentLoad } from '../../presence/presence.service';
import { WorkHours } from '../../settings/settings.service';

/** FR-4.12 — status groups in the order they receive conversations within a round. */
export const STATUS_ORDER = ['ONLINE', 'BUSY', 'AWAY'] as const;

const time = (d: Date | null) => (d ? new Date(d).getTime() : 0);

export function normalTiers(tiers: number[] | undefined): number[] {
  const t = [...new Set((tiers ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  return t.length ? t : [5, 10, 15, 20];
}

/**
 * FR-4.12 — round by round (5 → 10 → 15 → 20 conversations waiting for the sale's reply):
 * within a round, ONLINE sales first, then BUSY, then AWAY; inside a group the one furthest below their fair
 * share of the current batch (FR-4.14), else the highest rating first.
 * When every sale has reached the last round → null (the conversation stays in the queue, Meta AI answers).
 * A returning customer goes back to their previous sale when that sale is ONLINE and not full.
 */
export function pickTiered(
  candidates: AgentLoad[], tiers: number[], stickyId?: string | null, batch?: Batch | null, equal = false,
): { agent: AgentLoad; tier: number } | null {
  const ts = normalTiers(tiers);
  const last = ts[ts.length - 1];
  const pending = (a: AgentLoad) => a.pending ?? 0;
  if (stickyId) {
    const s = candidates.find((a) => a.userId === stickyId && a.status === 'ONLINE' && pending(a) < last);
    if (s) return { agent: s, tier: ts.find((t) => pending(s) < t) ?? last };
  }
  for (const cap of ts) {
    for (const st of STATUS_ORDER) {
      const group = candidates
        .filter((a) => a.status === st && pending(a) < cap)
        .sort((a, b) => (batch ? fairKey(a, batch, equal) - fairKey(b, batch, equal) || got(a, batch) - got(b, batch) : 0)
          || (b.score ?? 0) - (a.score ?? 0) || pending(a) - pending(b) || time(a.lastAssignedAt) - time(b.lastAssignedAt));
      if (group.length) return { agent: group[0], tier: cap };
    }
  }
  return null;
}

/**
 * FR-4.14 — fair share by rating inside a batch of N auto-assignments (default 50): each sale should get
 * score / Σscore of the batch (100 vs 50 points → ~33 vs ~17 of 50). After N the batch starts again from zero.
 */
export interface Batch {
  startedAt: string; total: number;
  /** Fair-share accounting (includes the head start given to late joiners). */
  counts: Record<string, number>;
  /** Customers really handed out in this batch. */
  real?: Record<string, number>;
}
/** How far behind a sale may fall before catching up stops counting (no burst after a long break). */
export const CATCH_UP = 3;

/** `equal` = module "Rải đều" (FR-4.15): everyone counts the same; the rating only breaks ties. */
export const weight = (a: AgentLoad, equal = false) => (equal ? 1 : Math.max(1, a.score ?? 0));
const got = (a: AgentLoad, b: Batch) => b.counts[a.userId] ?? 0;
/** Who would be least "over their share" after taking one more — smooth weighted round-robin. */
const fairKey = (a: AgentLoad, b: Batch, equal = false) => (got(a, b) + 1) / weight(a, equal);

export function newBatch(now = new Date()): Batch { return { startedAt: now.toISOString(), total: 0, counts: {}, real: {} }; }

/** One more customer for `userId`; a full batch starts a new one. */
export function recordBatch(b: Batch, userId: string, window: number): Batch {
  const next = {
    ...b, total: b.total + 1,
    counts: { ...b.counts, [userId]: (b.counts[userId] ?? 0) + 1 },
    real: { ...(b.real ?? {}), [userId]: (b.real?.[userId] ?? 0) + 1 },
  };
  return window > 0 && next.total >= window ? newBatch() : next;
}

/**
 * A sale who just came online (or was away a long time) starts near their fair share of what was already
 * handed out instead of 0 — otherwise they would receive every new customer until they caught up.
 */
export function levelBatch(b: Batch, candidates: AgentLoad[], equal = false): Batch {
  if (!b.total || !candidates.length) return b;
  // the pace of whoever is furthest ahead (customers per point); nobody may trail it by more than CATCH_UP customers
  const pace = Math.max(...candidates.map((a) => (b.counts[a.userId] ?? 0) / weight(a, equal)));
  const counts = { ...b.counts };
  for (const a of candidates) counts[a.userId] = Math.max(counts[a.userId] ?? 0, Math.floor(pace * weight(a, equal)) - CATCH_UP);
  return { ...b, counts };
}

/** Expected vs received for each sale in the batch (for the admin screen). */
export function batchReport(b: Batch, candidates: AgentLoad[], window: number, equal = false) {
  const sum = candidates.reduce((s, a) => s + weight(a, equal), 0);
  return candidates.map((a) => ({
    userId: a.userId, name: a.name, status: a.status, score: a.score ?? 0, received: b.real?.[a.userId] ?? 0,
    target: sum ? Math.round((window * weight(a, equal)) / sum) : 0, sharePercent: sum ? Math.round((1000 * weight(a, equal)) / sum) / 10 : 0,
  }));
}

const minutes = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '').trim());
  return m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : null;
};

export function validWorkHours(w: WorkHours) {
  return minutes(w.start) !== null && minutes(w.end) !== null && Array.isArray(w.days) && w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
}

/** FR-4.13 — working hours in Vietnam time (UTC+7). An overnight shift (22:00–06:00) belongs to the day it starts. */
export function inWorkHours(w: WorkHours | undefined, now = new Date()): boolean {
  if (!w?.enabled) return true;
  const s = minutes(w.start), e = minutes(w.end);
  if (s === null || e === null) return true;
  const vn = new Date(now.getTime() + 7 * 3600_000);
  const day = vn.getUTCDay();
  const min = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  const days = new Set(w.days ?? []);
  // breaks (e.g. lunch 12:00–13:00): nobody is assigned; an overnight break (23:00–01:00) also works
  for (const b of w.breaks ?? []) {
    const bs = minutes(b.start), be = minutes(b.end);
    if (bs === null || be === null || bs === be) continue;
    if (bs < be ? min >= bs && min < be : min >= bs || min < be) return false;
  }
  if (s === e) return days.has(day);
  if (s < e) return days.has(day) && min >= s && min < e;
  if (min >= s) return days.has(day);
  if (min < e) return days.has((day + 6) % 7);
  return false;
}
