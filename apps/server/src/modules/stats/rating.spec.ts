import { autoPoints, grade, monthDays } from './rating';

describe('staff rating (FR-6.8)', () => {
  it('scores higher-is-better linearly from floor to target', () => {
    expect(autoPoints(80, 20, 160, 0)).toBe(10);
    expect(autoPoints(200, 20, 160, 0)).toBe(20);
    expect(autoPoints(0, 20, 160, 0)).toBe(0);
  });
  it('scores lower-is-better when target < floor', () => {
    expect(autoPoints(30, 20, 60, 1800)).toBe(20);
    expect(autoPoints(930, 20, 60, 1800)).toBe(10);
    expect(autoPoints(4000, 20, 60, 1800)).toBe(0);
  });
  it('no data → 0 points', () => expect(autoPoints(null, 20, 60, 1800)).toBe(0));
  it('grades', () => {
    expect(grade(95)).toBe('Xuất sắc'); expect(grade(80)).toBe('Tốt'); expect(grade(60)).toBe('Đạt'); expect(grade(40)).toBe('Cần cải thiện');
  });
  it('month → day range', () => {
    expect(monthDays('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthDays('2028-02').to).toBe('2028-02-29');
    expect(() => monthDays('2026-13')).toThrow();
  });
});
