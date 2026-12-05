import { RATING_METRICS } from '../stats/rating';
import { avgWait, onTimeRate, Quality } from '../stats/reply-quality';

/** "4 phút 10 giây" */
export function duration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m} phút ${r} giây` : `${m} phút`;
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${h} giờ ${mm} phút` : `${h} giờ`;
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
export function fmt(metric: string, v: number | null | undefined): string {
  if (v === null || v === undefined) return 'chưa có số liệu';
  const unit = RATING_METRICS[metric]?.unit ?? '';
  if (unit === 'giây') return duration(v);
  if (unit === '%') return `${num(v)}%`;
  return `${num(v)} ${unit}`.trim();
}

export interface CriterionLike { id: string; name: string; kind: 'AUTO' | 'MANUAL'; metric: string | null; maxPoints: number; target: number | null; floor: number | null }
export interface CellLike { value?: number | null; points: number | null; note?: string | null }

const REPLY_METRICS = new Set(['avg_reply_seconds', 'on_time_rate', 'late_replies', 'ai_first']);
const p1 = (n: number) => Math.round(n * 10) / 10;

/**
 * FR-6.10 — one line per criterion that says *why* the sale got these points, e.g.
 * "Tốc độ trả lời: 3/20 — trung bình 22 phút (tối đa khi ≤ 1 phút, 0 điểm khi ≥ 30 phút); tháng này 7 lần để khách
 *  chờ quá 5 phút, 4 khách AI của Meta phải trả lời trước."
 * "Thái độ phục vụ: 3/15 — quản lý nhận xét: không thân thiện, thiếu lễ phép với khách."
 */
export function explainCriterion(c: CriterionLike, cell: CellLike | undefined, monthQ: Quality | undefined, waitMinutes: number): string {
  const head = `${c.name}: ${cell?.points === null || cell?.points === undefined ? '—' : p1(cell.points)}/${c.maxPoints}`;
  if (c.kind === 'MANUAL') {
    if (cell?.points === null || cell?.points === undefined) return `${head} — quản lý chưa chấm tháng này.`;
    const lost = c.maxPoints - cell.points;
    const why = cell.note?.trim() ? `quản lý nhận xét: ${cell.note.trim()}` : lost > 0 ? 'quản lý chưa ghi lý do trừ điểm' : 'quản lý chấm tối đa';
    return `${head} — ${why}.`;
  }
  const metric = c.metric ?? '';
  const lower = (c.target ?? 0) < (c.floor ?? 0);
  const rule = lower
    ? `tối đa khi ≤ ${fmt(metric, c.target)}, 0 điểm khi ≥ ${fmt(metric, c.floor)}`
    : `tối đa khi đạt ${fmt(metric, c.target)}${c.floor ? `, 0 điểm khi ≤ ${fmt(metric, c.floor)}` : ''}`;
  const parts = [`${RATING_METRICS[metric]?.label ?? metric} tháng này: ${fmt(metric, cell?.value)} (${rule})`];
  const v = cell?.value;
  if (v !== null && v !== undefined && (cell?.points ?? 0) < c.maxPoints && c.target !== null) {
    const gap = Math.abs(v - c.target);
    parts.push(lower ? `còn cao hơn mức tối đa ${fmt(metric, gap)}` : `còn thiếu ${fmt(metric, gap)} để đạt tối đa`);
  }
  if (REPLY_METRICS.has(metric) && monthQ?.turns) {
    const bits = [`${monthQ.turns} lượt khách nhắn, ${onTimeRate(monthQ)}% được trả lời trong ${waitMinutes} phút`];
    if (monthQ.late) bits.push(`${monthQ.late} lần để khách chờ quá ${waitMinutes} phút`);
    if (monthQ.aiFirst) bits.push(`${monthQ.aiFirst} khách AI/Meta phải trả lời trước`);
    if (monthQ.unanswered) bits.push(`${monthQ.unanswered} khách chưa được trả lời`);
    parts.push(bits.join(', '));
  }
  return `${head} — ${parts.join('; ')}.`;
}

export type Speed = 'Nhanh' | 'Bình thường' | 'Chậm' | 'Chưa có khách';

/** FR-6.10 — today's reply verdict. */
export function speedVerdict(q: Quality | undefined, waitMinutes: number): { speed: Speed; why: string } {
  if (!q?.turns) return { speed: 'Chưa có khách', why: 'không có lượt khách nhắn trong giờ làm việc' };
  const rate = onTimeRate(q)!, avg = avgWait(q);
  const facts = [
    `${q.turns} lượt khách nhắn`, `${rate}% trả lời trong ${waitMinutes} phút`, `trung bình ${duration(avg)}`,
    ...(q.late ? [`${q.late} lần trễ quá ${waitMinutes} phút`] : []),
    ...(q.aiFirst ? [`${q.aiFirst} khách AI/Meta trả lời trước`] : []),
    ...(q.unanswered ? [`${q.unanswered} khách chưa trả lời`] : []),
    ...(q.maxWait > waitMinutes * 60 ? [`lâu nhất ${duration(q.maxWait)}`] : []),
  ].join(', ');
  const speed: Speed = rate >= 90 && (avg ?? 0) <= 120 ? 'Nhanh' : rate < 70 || (avg ?? 0) > waitMinutes * 60 ? 'Chậm' : 'Bình thường';
  return { speed, why: facts };
}

/** FR-6.10 — did the sale get their share today, and if not, the likely reason. */
export function shareVerdict(
  received: number, target: number,
  ctx: { onlineSeconds: number; avgOnlineSeconds: number; backlogAlerts: number; late: number },
): string {
  const tol = Math.max(2, Math.round(target * 0.1));
  if (Math.abs(received - target) <= tol) return 'đúng tỉ lệ';
  if (received < target) {
    const why: string[] = [];
    if (ctx.avgOnlineSeconds && ctx.onlineSeconds < ctx.avgOnlineSeconds * 0.8) why.push(`online ít hơn (${duration(ctx.onlineSeconds)} so với trung bình ${duration(ctx.avgOnlineSeconds)})`);
    if (ctx.backlogAlerts || ctx.late) why.push('để nhiều khách chưa trả lời nên bị tạm dừng nhận khách mới');
    return `nhận ít hơn mục tiêu ${target - received} khách${why.length ? ` — ${why.join('; ')}` : ''}`;
  }
  return `nhận nhiều hơn mục tiêu ${received - target} khách — sale khác offline hoặc đã đủ giới hạn khách chưa trả lời nên được chia thêm`;
}
