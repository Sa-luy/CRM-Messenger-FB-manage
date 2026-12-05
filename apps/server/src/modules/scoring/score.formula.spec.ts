import { computeScore, dayKey } from './score.formula';

const t = (onlineHours: number, replies: number, avgSec: number) =>
  ({ onlineSeconds: onlineHours * 3600, replyCount: replies, replySecondsSum: replies * avgSec });

describe('computeScore (FR-10.2)', () => {
  it('new agent with no data → neutral 25', () => expect(computeScore(t(0, 0, 0)).score).toBe(25));
  it('40h online and ≤1 min replies → 100', () => expect(computeScore(t(40, 10, 30)).score).toBe(100));
  it('online points cap at the target', () => expect(computeScore(t(80, 0, 0)).score).toBe(75));
  it('slow replies (≥30 min) earn no speed points', () => expect(computeScore(t(20, 5, 3600)).score).toBe(25));
  it('speed is linear between 1 and 30 minutes', () => {
    const mid = (60 + 1800) / 2;
    expect(computeScore(t(0, 4, mid)).score).toBe(25);
  });
  it('more online + faster replies → higher score', () =>
    expect(computeScore(t(30, 20, 45)).score).toBeGreaterThan(computeScore(t(10, 20, 600)).score));
  it('reports components', () =>
    expect(computeScore(t(12.34, 2, 90))).toEqual({ score: expect.any(Number), onlineHours: 12.3, avgReplySeconds: 90, replies: 2 }));
});

describe('dayKey', () => {
  it('uses Vietnam time (UTC+7)', () => expect(dayKey(Date.UTC(2026, 11, 4, 18, 0))).toBe('2026-12-05'));
});
