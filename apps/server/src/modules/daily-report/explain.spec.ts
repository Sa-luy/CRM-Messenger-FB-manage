import { replyQuality, QMsg } from '../stats/reply-quality';
import { duration, explainCriterion, shareVerdict, speedVerdict } from './explain';

const T0 = Date.parse('2026-12-05T02:00:00Z'); // 09:00 VN
const at = (min: number) => new Date(T0 + min * 60_000);
const cust = (c: string, min: number): QMsg => ({ conversationId: c, direction: 'IN', senderType: 'CUSTOMER', senderUserId: null, createdAt: at(min) });
const sale = (c: string, min: number, u = 'S1'): QMsg => ({ conversationId: c, direction: 'OUT', senderType: 'AGENT', senderUserId: u, createdAt: at(min) });
const meta = (c: string, min: number): QMsg => ({ conversationId: c, direction: 'OUT', senderType: 'AGENT', senderUserId: null, createdAt: at(min) });

describe('replyQuality (FR-6.8b)', () => {
  const opts = { lateSeconds: 300, from: T0 - 3600_000, to: T0 + 86400_000, now: T0 + 60 * 60_000, assigneeOf: () => 'S1' };

  it('counts on-time, late, AI-first and unanswered turns', () => {
    const q = replyQuality([
      cust('a', 0), cust('a', 1), sale('a', 3), // on time (3 min from the first message)
      cust('b', 0), meta('b', 2), sale('b', 9), // late and Meta answered first
      cust('c', 10), // never answered, 50 min ago
      cust('a', 20), sale('a', 21), // second turn in a: on time
    ], opts).get('S1')!;
    expect(q).toMatchObject({ turns: 4, onTime: 2, late: 2, aiFirst: 1, unanswered: 1, replied: 3 });
    expect(q.maxWait).toBe(540);
  });

  it('skips turns outside working hours', () => {
    const q = replyQuality([cust('a', 0), sale('a', 30)], { ...opts, counts: () => false });
    expect(q.size).toBe(0);
  });
});

describe('explanations (FR-6.10)', () => {
  it('auto criterion with reply details', () => {
    const line = explainCriterion(
      { id: '1', name: 'Tốc độ trả lời', kind: 'AUTO', metric: 'avg_reply_seconds', maxPoints: 20, target: 60, floor: 1800 },
      { value: 1320, points: 3 },
      { turns: 40, onTime: 30, late: 10, aiFirst: 4, unanswered: 1, replied: 39, waitSum: 0, maxWait: 0 }, 5,
    );
    expect(line).toContain('Tốc độ trả lời: 3/20');
    expect(line).toContain('22 phút');
    expect(line).toContain('10 lần để khách chờ quá 5 phút');
    expect(line).toContain('4 khách AI/Meta phải trả lời trước');
  });

  it('manual criterion quotes the manager', () => {
    const c = { id: '2', name: 'Thái độ phục vụ', kind: 'MANUAL' as const, metric: null, maxPoints: 15, target: null, floor: null };
    expect(explainCriterion(c, { points: 3, note: 'không thân thiện, thiếu lễ phép với khách' }, undefined, 5))
      .toBe('Thái độ phục vụ: 3/15 — quản lý nhận xét: không thân thiện, thiếu lễ phép với khách.');
    expect(explainCriterion(c, { points: null }, undefined, 5)).toContain('chưa chấm');
  });

  it('speed and share verdicts', () => {
    expect(speedVerdict({ turns: 10, onTime: 10, late: 0, aiFirst: 0, unanswered: 0, replied: 10, waitSum: 300, maxWait: 60 }, 5).speed).toBe('Nhanh');
    expect(speedVerdict({ turns: 10, onTime: 5, late: 5, aiFirst: 3, unanswered: 0, replied: 10, waitSum: 6000, maxWait: 900 }, 5).speed).toBe('Chậm');
    expect(shareVerdict(33, 32, { onlineSeconds: 1, avgOnlineSeconds: 1, backlogAlerts: 0, late: 0 })).toBe('đúng tỉ lệ');
    expect(shareVerdict(10, 20, { onlineSeconds: 3600, avgOnlineSeconds: 7200, backlogAlerts: 1, late: 0 })).toMatch(/ít hơn mục tiêu 10 khách — online ít hơn .*tạm dừng/);
    expect(duration(250)).toBe('4 phút 10 giây');
  });
});
