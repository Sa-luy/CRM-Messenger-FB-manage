import { bucketOf, periodRange } from './report';

// 2026-12-04 10:30 in Vietnam = 03:30 UTC (a Friday)
const NOW = Date.UTC(2026, 11, 4, 3, 30);
const vn = (t: number) => new Date(t + 7 * 3600_000).toISOString().slice(0, 16);

describe('periodRange (FR-6.6, Vietnam time)', () => {
  it('day → 24 hourly buckets from local midnight', () => {
    const r = periodRange('day', NOW);
    expect(vn(r.start)).toBe('2026-12-04T00:00');
    expect(vn(r.end)).toBe('2026-12-05T00:00');
    expect(r.buckets).toHaveLength(24);
  });
  it('week → Monday..Sunday', () => {
    const r = periodRange('week', NOW);
    expect(vn(r.start)).toBe('2026-11-30T00:00');
    expect(r.buckets.map((b) => b.label)[0]).toBe('T2 30/11');
    expect(r.buckets).toHaveLength(7);
  });
  it('month → one bucket per day of the month', () => {
    const r = periodRange('month', NOW);
    expect(vn(r.start)).toBe('2026-12-01T00:00');
    expect(vn(r.end)).toBe('2027-01-01T00:00');
    expect(r.buckets).toHaveLength(31);
  });
  it('year → 12 months', () => {
    const r = periodRange('year', NOW);
    expect(vn(r.start)).toBe('2026-01-01T00:00');
    expect(r.buckets).toHaveLength(12);
  });
  it('bucketOf places a timestamp in its bucket', () => {
    const r = periodRange('day', NOW);
    expect(r.buckets[bucketOf(NOW, r.buckets)].label).toBe('10h');
    expect(bucketOf(r.start, r.buckets)).toBe(0);
  });
});

describe('dayRange (filters "Từ ngày – Đến ngày")', () => {
  const { dayRange } = jest.requireActual('./report');
  it('defaults to the 1st of the current month → today', () => {
    const r = dayRange(undefined, undefined, NOW);
    expect([r.from, r.to, r.days.length]).toEqual(['2026-12-01', '2026-12-04', 4]);
  });
  it('is inclusive of the end day, in VN time', () => {
    const r = dayRange('2026-12-01', '2026-12-31', NOW);
    expect(r.days).toHaveLength(31);
    expect(vn(r.start)).toBe('2026-12-01T00:00');
    expect(vn(r.end)).toBe('2027-01-01T00:00');
  });
  it('rejects reversed ranges', () => expect(() => dayRange('2026-12-05', '2026-12-01', NOW)).toThrow());
});
