import { LeastLoadStrategy, RoundRobinStrategy, ScoreStrategy } from './routing.strategy';

const a = (userId: string, open: number, last: string | null) =>
  ({ userId, name: userId, open, max: 5, lastAssignedAt: last ? new Date(last) : null });

describe('LeastLoadStrategy (FR-4.3)', () => {
  const s = new LeastLoadStrategy();
  it('returns null when nobody is available', () => expect(s.pick([])).toBeNull());
  it('picks the agent with fewest open conversations', () =>
    expect(s.pick([a('lan', 3, null), a('nam', 1, '2026-01-01'), a('hoa', 2, null)])!.userId).toBe('nam'));
  it('breaks ties by longest since last assignment', () =>
    expect(s.pick([a('lan', 1, '2026-01-02'), a('nam', 1, '2026-01-01')])!.userId).toBe('nam'));
  it('prefers never-assigned agents on a tie', () =>
    expect(s.pick([a('lan', 0, '2026-01-02'), a('nam', 0, null)])!.userId).toBe('nam'));
});

describe('RoundRobinStrategy', () => {
  it('ignores load and rotates by last assignment', () =>
    expect(new RoundRobinStrategy().pick([a('lan', 0, '2026-01-02'), a('nam', 4, '2026-01-01')])!.userId).toBe('nam'));
});

describe('ScoreStrategy (FR-4.10)', () => {
  const s = new ScoreStrategy();
  const sc = (userId: string, score: number, open: number, last: string | null = null) => ({ ...a(userId, open, last), score });
  it('gives the highest score the conversation even when busier', () =>
    expect(s.pick([sc('test', 40, 0), sc('agent', 80, 9)])!.userId).toBe('agent'));
  it('falls to the next score once the top agent is full (filtered out by capacity)', () =>
    expect(s.pick([sc('test', 40, 0), sc('admin', 30, 0)])!.userId).toBe('test'));
  it('ties on score → fewer open → longest since last assignment', () => {
    expect(s.pick([sc('lan', 50, 2), sc('nam', 50, 1)])!.userId).toBe('nam');
    expect(s.pick([sc('lan', 50, 1, '2026-01-02'), sc('nam', 50, 1, '2026-01-01')])!.userId).toBe('nam');
  });
});
