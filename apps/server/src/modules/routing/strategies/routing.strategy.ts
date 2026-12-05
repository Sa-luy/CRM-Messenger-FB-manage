import { AgentLoad } from '../../presence/presence.service';

/** spec: FR-4.8 — pluggable assignment strategy. */
export interface RoutingStrategy {
  readonly name: string;
  pick(candidates: AgentLoad[]): AgentLoad | null;
}

const time = (d: Date | null) => (d ? new Date(d).getTime() : 0);

/** FR-4.3: fewest open conversations; tie → assigned longest ago. */
export class LeastLoadStrategy implements RoutingStrategy {
  readonly name = 'least_load';
  pick(c: AgentLoad[]) {
    return [...c].sort((a, b) => a.open - b.open || time(a.lastAssignedAt) - time(b.lastAssignedAt))[0] ?? null;
  }
}

/** Fair rotation regardless of current load. */
export class RoundRobinStrategy implements RoutingStrategy {
  readonly name = 'round_robin';
  pick(c: AgentLoad[]) {
    return [...c].sort((a, b) => time(a.lastAssignedAt) - time(b.lastAssignedAt))[0] ?? null;
  }
}

/**
 * FR-4.10: highest system score first, until that agent reaches maxConcurrent (candidates are already
 * filtered to open < max); tie → fewer open → assigned longest ago.
 */
export class ScoreStrategy implements RoutingStrategy {
  readonly name = 'score';
  pick(c: AgentLoad[]) {
    return [...c].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.open - b.open || time(a.lastAssignedAt) - time(b.lastAssignedAt))[0] ?? null;
  }
}

export const STRATEGIES: Record<string, RoutingStrategy> = {
  least_load: new LeastLoadStrategy(),
  round_robin: new RoundRobinStrategy(),
  score: new ScoreStrategy(),
};
