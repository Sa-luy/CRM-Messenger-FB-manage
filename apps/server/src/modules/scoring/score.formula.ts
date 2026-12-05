/**
 * spec: FR-10.2 — agent "system score" 0–100. All tunables live here so the formula can change
 * without touching routing.
 */
export const SCORE_RULES = {
  windowDays: 7,
  onlineTargetHours: 40, // ≥ this many online hours in the window → full 50 online points
  fastReplySeconds: 60, // average ≤ 1 min → full 50 speed points
  slowReplySeconds: 1800, // average ≥ 30 min → 0 speed points
  replyCapSeconds: 1800, // a single very late reply counts at most this much
  neutralSpeedPoints: 25, // no replies measured yet
};

export interface StatTotals { onlineSeconds: number; replyCount: number; replySecondsSum: number }
export interface AgentScore { score: number; onlineHours: number; avgReplySeconds: number | null; replies: number }

export function computeScore(t: StatTotals, r = SCORE_RULES): AgentScore {
  const onlineHours = t.onlineSeconds / 3600;
  const onlinePts = Math.min(onlineHours / r.onlineTargetHours, 1) * 50;
  const avg = t.replyCount > 0 ? t.replySecondsSum / t.replyCount : null;
  const speedPts = avg === null ? r.neutralSpeedPoints
    : avg <= r.fastReplySeconds ? 50
    : avg >= r.slowReplySeconds ? 0
    : (50 * (r.slowReplySeconds - avg)) / (r.slowReplySeconds - r.fastReplySeconds);
  return {
    score: Math.round(onlinePts + speedPts),
    onlineHours: Math.round(onlineHours * 10) / 10,
    avgReplySeconds: avg === null ? null : Math.round(avg),
    replies: t.replyCount,
  };
}

/** Day key in Vietnam time (UTC+7, no DST). */
export function dayKey(ts = Date.now()) {
  return new Date(ts + 7 * 3600_000).toISOString().slice(0, 10);
}
