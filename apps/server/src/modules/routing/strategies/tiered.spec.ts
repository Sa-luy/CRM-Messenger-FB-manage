import { AgentLoad } from '../../presence/presence.service';
import { Batch, inWorkHours, levelBatch, newBatch, pickTiered, recordBatch } from './tiered';

const a = (userId: string, status: AgentLoad['status'], score: number, pending: number): AgentLoad =>
  ({ userId, name: userId, open: pending, max: 10, lastAssignedAt: null, status, score, pending });

describe('pickTiered (FR-4.12)', () => {
  const T = [5, 10, 15, 20];

  it('fills the best-rated online sale up to 5, then the next one', () => {
    expect(pickTiered([a('A', 'ONLINE', 90, 4), a('B', 'ONLINE', 70, 0)], T)!.agent.userId).toBe('A');
    expect(pickTiered([a('A', 'ONLINE', 90, 5), a('B', 'ONLINE', 70, 0)], T)!.agent.userId).toBe('B');
  });

  it('round 5: online → busy → away before anyone gets a 6th', () => {
    const team = [a('A', 'ONLINE', 90, 5), a('B', 'BUSY', 95, 3), a('C', 'AWAY', 99, 0)];
    expect(pickTiered(team, T)).toEqual({ agent: team[1], tier: 5 });
    team[1].pending = 5;
    expect(pickTiered(team, T)!.agent.userId).toBe('C');
    team[2].pending = 5;
    expect(pickTiered(team, T)).toEqual({ agent: team[0], tier: 10 }); // round 10 starts with online again
  });

  it('stops after the last round (Meta AI keeps the customer)', () => {
    expect(pickTiered([a('A', 'ONLINE', 90, 20), a('B', 'AWAY', 50, 20)], T)).toBeNull();
    expect(pickTiered([], T)).toBeNull();
  });

  it('returns a customer to their previous sale only when that sale is online and not full', () => {
    const team = [a('A', 'ONLINE', 90, 0), a('B', 'ONLINE', 10, 7)];
    expect(pickTiered(team, T, 'B')!.agent.userId).toBe('B');
    team[1].status = 'AWAY';
    expect(pickTiered(team, T, 'B')!.agent.userId).toBe('A');
  });

  it('ignores bad tier settings', () => {
    expect(pickTiered([a('A', 'ONLINE', 90, 4)], [])!.tier).toBe(5);
    expect(pickTiered([a('A', 'ONLINE', 90, 2)], [3, 3, -1])).toEqual({ agent: expect.anything(), tier: 3 });
  });
});

describe('inWorkHours (FR-4.13, VN time)', () => {
  const vn = (iso: string) => new Date(`${iso}+07:00`); // 2026-12-04 is a Friday
  const day = { enabled: true, start: '08:00', end: '22:00', days: [1, 2, 3, 4, 5] };

  it('day shift', () => {
    expect(inWorkHours(day, vn('2026-12-04T08:00:00'))).toBe(true);
    expect(inWorkHours(day, vn('2026-12-04T07:59:00'))).toBe(false);
    expect(inWorkHours(day, vn('2026-12-04T22:00:00'))).toBe(false);
    expect(inWorkHours(day, vn('2026-12-05T10:00:00'))).toBe(false); // Saturday off
  });

  it('overnight shift belongs to the day it starts', () => {
    const night = { enabled: true, start: '22:00', end: '06:00', days: [5] }; // Friday night
    expect(inWorkHours(night, vn('2026-12-04T23:00:00'))).toBe(true);
    expect(inWorkHours(night, vn('2026-12-05T05:00:00'))).toBe(true);
    expect(inWorkHours(night, vn('2026-12-05T23:00:00'))).toBe(false);
  });

  it('no assignment during the lunch break', () => {
    const lunch = { ...day, breaks: [{ start: '12:00', end: '13:00' }] };
    expect(inWorkHours(lunch, vn('2026-12-04T11:59:00'))).toBe(true);
    expect(inWorkHours(lunch, vn('2026-12-04T12:00:00'))).toBe(false);
    expect(inWorkHours(lunch, vn('2026-12-04T12:59:00'))).toBe(false);
    expect(inWorkHours(lunch, vn('2026-12-04T13:00:00'))).toBe(true);
  });

  it('disabled = always on', () => {
    expect(inWorkHours({ ...day, enabled: false }, vn('2026-12-05T03:00:00'))).toBe(true);
    expect(inWorkHours(undefined)).toBe(true);
  });
});

describe('fair share by rating (FR-4.14)', () => {
  const T = [5, 10, 15, 20];
  /** Hand out n customers; every sale answers at once (pending stays 0), so the round cap never binds. */
  function run(team: AgentLoad[], n: number, window = 50, b: Batch = newBatch()) {
    const got: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      b = levelBatch(b, team);
      const p = pickTiered(team, T, null, b)!;
      got[p.agent.userId] = (got[p.agent.userId] ?? 0) + 1;
      b = recordBatch(b, p.agent.userId, window);
    }
    return { got, b };
  }

  it('100 vs 50 points over 50 customers → about 33 vs 17, even when the top sale answers instantly', () => {
    const { got } = run([a('S1', 'ONLINE', 100, 0), a('S2', 'ONLINE', 50, 0)], 50);
    expect(got.S1).toBeGreaterThanOrEqual(32); expect(got.S1).toBeLessThanOrEqual(34);
    expect(got.S1 + got.S2).toBe(50);
  });

  it('5 online sales share by score and the mix is spread out, not in blocks', () => {
    const team = [a('A', 'ONLINE', 100, 0), a('B', 'ONLINE', 80, 0), a('C', 'ONLINE', 60, 0), a('D', 'ONLINE', 40, 0), a('E', 'ONLINE', 20, 0)];
    const { got } = run(team, 50);
    // shares 100/300 … 20/300 of 50 = 16.7, 13.3, 10, 6.7, 3.3
    expect(got).toEqual({ A: expect.any(Number), B: expect.any(Number), C: expect.any(Number), D: expect.any(Number), E: expect.any(Number) });
    for (const [id, want] of [['A', 16.7], ['B', 13.3], ['C', 10], ['D', 6.7], ['E', 3.3]] as const) expect(Math.abs(got[id] - want)).toBeLessThanOrEqual(1);
    const first10 = run(team, 10).got;
    expect(Object.keys(first10).length).toBeGreaterThanOrEqual(4);
  });

  it('a new batch starts after the window', () => {
    const { b } = run([a('S1', 'ONLINE', 100, 0), a('S2', 'ONLINE', 50, 0)], 52);
    expect(b.total).toBe(2);
  });

  it('a sale who logs in mid-batch is not flooded to catch up', () => {
    const s1 = a('S1', 'ONLINE', 100, 0), s2 = a('S2', 'ONLINE', 100, 0);
    let { b } = run([s1], 30, 100);
    const r = run([s1, s2], 10, 100, b);
    expect(r.got.S2).toBeLessThanOrEqual(7); // a small head start, not 10 in a row
    expect(r.got.S1).toBeGreaterThanOrEqual(3);
  });

  it('the round cap still wins: a sale with 5 unanswered gets nothing in round 5', () => {
    const b = levelBatch(newBatch(), []);
    expect(pickTiered([a('S1', 'ONLINE', 100, 0), a('S2', 'ONLINE', 50, 5)], T, null, { ...b, total: 10, counts: { S1: 9, S2: 0 } })!.agent.userId).toBe('S1');
  });
});

describe('module 2 — Rải đều (FR-4.15)', () => {
  it('spreads evenly whatever the score, highest score first on ties, up to the cap', () => {
    const team = [a('A', 'ONLINE', 100, 0), a('B', 'ONLINE', 50, 0), a('C', 'ONLINE', 10, 0)];
    let b = newBatch();
    const order: string[] = [];
    for (let i = 0; i < 9; i++) {
      b = levelBatch(b, team, true);
      const p = pickTiered(team, [20], null, b, true)!;
      order.push(p.agent.userId);
      b = recordBatch(b, p.agent.userId, 0);
    }
    expect(order.slice(0, 3)).toEqual(['A', 'B', 'C']);
    expect(order.filter((x) => x === 'C').length).toBe(3);
    expect(pickTiered([a('A', 'ONLINE', 100, 20)], [20], null, b, true)).toBeNull();
  });
});
