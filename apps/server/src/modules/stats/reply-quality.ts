/**
 * spec: FR-6.8b — how each sale answers customers, per "turn": a turn starts with a customer message and ends
 * with the first message a sale sends from this system. Within a turn we note how long the customer waited,
 * whether a Meta reply (Business Suite / Meta AI — an outgoing message no sale sent) came first, and whether
 * nobody answered at all. Turns that start outside working hours are not counted (nobody is on shift then).
 */
export interface QMsg {
  conversationId: string;
  direction: string;
  senderType: string;
  senderUserId: string | null;
  createdAt: Date | string;
}

export interface Quality {
  turns: number;
  /** answered by the sale within the limit */
  onTime: number;
  /** answered late, or not answered and already past the limit */
  late: number;
  /** a Meta (AI / Business Suite) reply came before the sale's reply */
  aiFirst: number;
  /** still not answered by the sale */
  unanswered: number;
  /** waiting time of the answered turns */
  replied: number;
  waitSum: number;
  maxWait: number;
}

const empty = (): Quality => ({ turns: 0, onTime: 0, late: 0, aiFirst: 0, unanswered: 0, replied: 0, waitSum: 0, maxWait: 0 });
const t = (d: Date | string) => new Date(d).getTime();

export function replyQuality(
  msgs: QMsg[], opts: { lateSeconds: number; from: number; to: number; now?: number; assigneeOf: (conversationId: string) => string | null; counts?: (start: number) => boolean },
): Map<string, Quality> {
  const now = opts.now ?? Date.now();
  const out = new Map<string, Quality>();
  const byConv = new Map<string, QMsg[]>();
  for (const m of msgs) { const l = byConv.get(m.conversationId) ?? []; l.push(m); byConv.set(m.conversationId, l); }

  const close = (user: string | null, start: number, end: number | null, aiFirst: boolean) => {
    if (!user || start < opts.from || start >= opts.to || (opts.counts && !opts.counts(start))) return;
    const q = out.get(user) ?? empty();
    q.turns++;
    const wait = ((end ?? now) - start) / 1000;
    if (end === null) {
      q.unanswered++;
      if (wait > opts.lateSeconds) q.late++;
    } else {
      q.replied++; q.waitSum += wait; q.maxWait = Math.max(q.maxWait, wait);
      if (wait > opts.lateSeconds) q.late++; else q.onTime++;
    }
    if (aiFirst) q.aiFirst++;
    out.set(user, q);
  };

  for (const [conv, list] of byConv) {
    list.sort((a, b) => t(a.createdAt) - t(b.createdAt));
    let start: number | null = null;
    let ai = false;
    for (const m of list) {
      if (m.direction === 'IN' && m.senderType === 'CUSTOMER') {
        if (start === null) { start = t(m.createdAt); ai = false; }
      } else if (m.direction === 'OUT' && start !== null) {
        if (m.senderUserId) { close(m.senderUserId, start, t(m.createdAt), ai); start = null; }
        else if (m.senderType === 'AGENT' || m.senderType === 'BOT') ai = true; // Meta inbox / Meta AI answered first
      }
    }
    if (start !== null) close(opts.assigneeOf(conv), start, null, ai);
  }
  return out;
}

export const avgWait = (q?: Quality) => (q?.replied ? Math.round(q.waitSum / q.replied) : null);
export const onTimeRate = (q?: Quality) => (q?.turns ? Math.round((q.onTime / q.turns) * 100) : null);
