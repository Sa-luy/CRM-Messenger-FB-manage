import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { SettingsService } from '../settings/settings.service';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, Repository } from 'typeorm';
import { AgentStatus, Conversation, User, receivesAutoAssign } from '../../database/entities';
import { Events } from '../../common/events';

export interface AgentLoad {
  userId: string; name: string; open: number; max: number; lastAssignedAt: Date | null; score?: number;
  /** FR-4.12 — effective status and conversations still waiting for this sale's reply. */
  status?: AgentStatus; pending?: number;
}

/**
 * Tracks socket presence + chosen status. spec: FR-3.2–3.5, design §4.3
 * In-memory: single process (NFR-1). Replace with a Redis-backed store to scale out.
 */
@Injectable()
export class PresenceService {
  private readonly log = new Logger(PresenceService.name);
  private readonly sockets = new Map<string, Set<string>>();
  private readonly graceTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
    private readonly settings: SettingsService,
  ) {}

  isConnected(userId: string) {
    return (this.sockets.get(userId)?.size ?? 0) > 0 || this.graceTimers.has(userId);
  }

  effective(user: Pick<User, 'id' | 'status'>): AgentStatus {
    return this.isConnected(user.id) ? user.status : 'OFFLINE';
  }

  async connect(userId: string, socketId: string) {
    const wasConnected = this.isConnected(userId);
    const timer = this.graceTimers.get(userId);
    if (timer) { clearTimeout(timer); this.graceTimers.delete(userId); }
    const set = this.sockets.get(userId) ?? new Set<string>();
    set.add(socketId);
    this.sockets.set(userId, set);

    const user = await this.users.findOneBy({ id: userId });
    if (!user) return;
    // Already connected (another tab / reconnect grace) and not logged out → nothing changes.
    if (wasConnected && user.status !== 'OFFLINE') return;
    if (user.status === 'OFFLINE') { user.status = 'ONLINE'; await this.users.update({ id: userId }, { status: 'ONLINE' }); }
    this.events.emit(Events.PRESENCE_CHANGED, { userId, status: user.status });
    if (user.status === 'ONLINE') this.events.emit(Events.PRESENCE_AVAILABLE, { userId });
  }

  disconnect(userId: string, socketId: string) {
    const set = this.sockets.get(userId);
    if (!set) return;
    set.delete(socketId);
    if (set.size > 0) return;
    this.sockets.delete(userId);
    const graceMs = (this.config.get<number>('presenceGraceSeconds') ?? 60) * 1000;
    this.graceTimers.set(userId, setTimeout(() => this.expire(userId), graceMs));
  }

  private async expire(userId: string) {
    this.graceTimers.delete(userId);
    if (this.isConnected(userId)) return;
    const user = await this.users.findOneBy({ id: userId });
    this.log.log(`${user?.name ?? userId} went offline`);
    this.events.emit(Events.PRESENCE_CHANGED, { userId, status: 'OFFLINE' });
    if (user?.status === 'ONLINE' || user?.status === 'BUSY') this.events.emit(Events.PRESENCE_UNAVAILABLE, { userId });
  }

  async setStatus(userId: string, status: AgentStatus) {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) return;
    const before = this.effective(user);
    await this.users.update({ id: userId }, { status });
    const after = this.effective({ id: userId, status });
    this.events.emit(Events.PRESENCE_CHANGED, { userId, status: after });
    if (after === 'ONLINE' && before !== 'ONLINE') this.events.emit(Events.PRESENCE_AVAILABLE, { userId });
    if ((after === 'AWAY' || after === 'OFFLINE') && before !== after) this.events.emit(Events.PRESENCE_UNAVAILABLE, { userId });
    return { status: after };
  }

  async openCounts(userIds?: string[]): Promise<Map<string, number>> {
    const qb = this.convs.createQueryBuilder('c')
      .select('c.assigneeId', 'uid').addSelect('COUNT(*)', 'n')
      .where('c.status = :s', { s: 'OPEN' }).andWhere('c.assigneeId IS NOT NULL');
    if (userIds?.length) qb.andWhere('c.assigneeId IN (:...ids)', { ids: userIds });
    const rows = await qb.groupBy('c.assigneeId').getRawMany<{ uid: string; n: string }>();
    return new Map(rows.map((r) => [r.uid, Number(r.n)]));
  }

  /** ONLINE && connected && open < maxConcurrent. spec: FR-3.5 */
  async availableAgents(opts: { ignoreAutoAssign?: boolean } = {}): Promise<AgentLoad[]> {
    const ids = [...new Set([...this.sockets.keys(), ...this.graceTimers.keys()])];
    if (!ids.length) return [];
    const users = (await this.users.findBy({ id: In(ids), isActive: true, status: 'ONLINE' }))
      .filter((u) => opts.ignoreAutoAssign || receivesAutoAssign(u)); // FR-4.11
    const counts = await this.openCounts(users.map((u) => u.id));
    return users
      .map((u) => ({ userId: u.id, name: u.name, open: counts.get(u.id) ?? 0, max: u.maxConcurrent, lastAssignedAt: u.lastAssignedAt }))
      .filter((a) => a.open < a.max);
  }

  async pendingCounts(userIds: string[]): Promise<Map<string, number>> {
    if (!userIds.length) return new Map();
    const rows = await this.convs.createQueryBuilder('c')
      .select('c.assigneeId', 'uid').addSelect('COUNT(*)', 'n')
      .where('c.status = :s', { s: 'OPEN' }).andWhere('c.salePending = :p', { p: true })
      .andWhere('c.assigneeId IN (:...ids)', { ids: userIds })
      .groupBy('c.assigneeId').getRawMany<{ uid: string; n: string }>();
    return new Map(rows.map((r) => [r.uid, Number(r.n)]));
  }

  /**
   * FR-4.12 — every connected sale that takes auto-assignment and is ONLINE, BUSY or AWAY (never OFFLINE),
   * with how many conversations are still waiting for their reply. maxConcurrent does not apply here.
   */
  async tieredAgents(): Promise<AgentLoad[]> {
    const ids = [...new Set([...this.sockets.keys(), ...this.graceTimers.keys()])];
    if (!ids.length) return [];
    const users = (await this.users.findBy({ id: In(ids), isActive: true, status: In(['ONLINE', 'BUSY', 'AWAY']) }))
      .filter((u) => receivesAutoAssign(u));
    const [open, pending] = await Promise.all([this.openCounts(users.map((u) => u.id)), this.pendingCounts(users.map((u) => u.id))]);
    return users.map((u) => ({
      userId: u.id, name: u.name, open: open.get(u.id) ?? 0, max: u.maxConcurrent, lastAssignedAt: u.lastAssignedAt,
      status: u.status, pending: pending.get(u.id) ?? 0,
    }));
  }

  /** Online, connected and below capacity — regardless of the auto-assign flag. */
  async isAvailable(userId: string) {
    return (await this.availableAgents({ ignoreAutoAssign: true })).some((a) => a.userId === userId);
  }

  async list() {
    const users = await this.users.find({ where: { isActive: true }, order: { name: 'ASC' } });
    const [counts, pending] = await Promise.all([this.openCounts(), this.pendingCounts(users.map((u) => u.id))]);
    // FR-4.12/4.15 — what limits a sale depends on the routing mode: modules 1/2 count customers waiting for their reply
    // against the module's cap (per-user maxConcurrent is ignored there); the other modes count open chats / maxConcurrent
    const st = this.settings.get('routing.strategy');
    const moduleCap = st === 'spread' ? Number(this.settings.get('routing.spreadCap')) : st === 'tiered' ? Math.max(...(this.settings.get('routing.tiers') as number[])) : null;
    return users.map((u) => {
      const open = counts.get(u.id) ?? 0, waiting = pending.get(u.id) ?? 0;
      return {
        id: u.id, name: u.name, role: u.role, avatarUrl: u.avatarUrl ?? null, status: this.effective(u), open, max: u.maxConcurrent, autoAssign: receivesAutoAssign(u),
        pending: waiting,
        load: moduleCap !== null
          ? { n: waiting, cap: moduleCap, label: `${waiting}/${moduleCap} chưa trả lời` }
          : { n: open, cap: u.maxConcurrent, label: `${open}/${u.maxConcurrent}` },
      };
    });
  }
}
