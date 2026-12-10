import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, Post } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { Mutex } from 'async-mutex';
import { In, Repository } from 'typeorm';
import { Contact, Conversation, Message, Setting, User } from '../../database/entities';
import { Events, MessageReceivedEvent } from '../../common/events';
import { AuthUser, Roles, isAdmin } from '../../common/auth.decorators';
import { addSystemMessage } from '../../database/system-message';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { AgentLoad, PresenceService } from '../presence/presence.service';
import { STRATEGIES } from './strategies/routing.strategy';
import { Batch, batchReport, inWorkHours, levelBatch, newBatch, pickTiered, recordBatch } from './strategies/tiered';
import { ScoringService } from '../scoring/scoring.service';
import { OWNED_CHANNELS } from '../channels/core/channel.types';

const BATCH_KEYS = { tiered: 'routing.batchState', spread: 'routing.spreadState' } as const;
const vnDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

/** Assigns conversations to available agents. spec: FR-4, design §4.2 */
@Injectable()
export class RoutingService {
  private readonly log = new Logger(RoutingService.name);
  /** Serialises all assignment decisions in this process (no double-assign, no over-capacity). */
  private readonly mutex = new Mutex();
  private readonly requeueTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    @InjectRepository(Setting) private readonly settingsRepo: Repository<Setting>,
    private readonly presence: PresenceService,
    private readonly scoring: ScoringService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
  ) {}

  // ---------- event handlers ----------

  /** FR-1.8 — a comment thread, or the Messenger chat a comment opened: to the given sale (the one holding the comment), else routed. */
  @OnEvent(Events.CONVERSATION_QUEUED, { async: true, promisify: true })
  async onQueued(e: { conversationId: string; assigneeId?: string | null }) {
    if (e.assigneeId) {
      const to = e.assigneeId;
      await this.mutex.runExclusive(async () => {
        const conv = await this.convs.findOneBy({ id: e.conversationId });
        if (!conv || conv.status === 'SPAM' || conv.assigneeId) return;
        await this.applyAssignment(conv, to, null);
        this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
      }).catch((err) => this.log.error(err));
      return;
    }
    return this.onMessage(e);
  }

  @OnEvent(Events.MESSAGE_RECEIVED, { async: true, promisify: true })
  async onMessage(e: Pick<MessageReceivedEvent, 'conversationId'>) {
    if (await this.keepWithOwner(e.conversationId)) return; // FR-9.4, FR-9.5
    if (!this.settings.get('routing.autoAssign')) return;
    await this.mutex.runExclusive(async () => {
      const conv = await this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true } });
      if (!conv || conv.status === 'SPAM') return;
      if (conv.status === 'OPEN' && conv.assigneeId) return;
      await this.autoAssign(conv);
    }).catch((err) => this.log.error(err));
  }

  /**
   * FR-9.4 — a chat on a Zalo number pinned to one sale always stays with that sale: reopened and given back to
   * them, never queued or handed to someone else. Returns false otherwise (a shared Zalo number is routed normally).
   * FR-9.5 — the same for a sale's personal Telegram account (always has an owner).
   */
  private async keepWithOwner(conversationId: string): Promise<boolean> {
    const conv = await this.convs.findOne({ where: { id: conversationId }, relations: { page: true } });
    if (!conv || !OWNED_CHANNELS.includes(conv.channel)) return false;
    if (!conv.page?.ownerUserId) return false;
    if (conv.status === 'SPAM') return true;
    const owner = conv.page.ownerUserId;
    if (conv.assigneeId === owner && conv.status === 'OPEN') return true;
    await this.mutex.runExclusive(async () => {
      if (conv.assigneeId !== owner) await this.applyAssignment(conv, owner, null);
      else await this.convs.update({ id: conv.id }, { status: 'OPEN', queuedAt: null });
      this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
    }).catch((err) => this.log.error(err));
    return true;
  }

  @OnEvent(Events.PRESENCE_AVAILABLE, { async: true })
  async onAvailable({ userId }: { userId: string }) {
    const t = this.requeueTimers.get(userId);
    if (t) { clearTimeout(t); this.requeueTimers.delete(userId); }
    await this.drainQueue();
  }

  @OnEvent(Events.CONVERSATION_CLOSED, { async: true })
  async onClosed() {
    await this.drainQueue();
  }

  /** FR-4.12 — a sale answered: they have room again, so waiting customers get handed out. */
  @OnEvent(Events.SALE_REPLIED, { async: true })
  async onSaleReplied() {
    await this.drainQueue();
  }

  /** FR-4.5 — give the agent a chance to come back before returning their waiting customers to the queue. */
  @OnEvent(Events.PRESENCE_UNAVAILABLE)
  onUnavailable({ userId }: { userId: string }) {
    if (this.requeueTimers.has(userId)) return;
    // tiered mode still hands conversations to AWAY sales — only going offline returns their customers
    if (this.tiered() && this.presence.isConnected(userId)) return;
    const ms = (this.config.get<number>('reassignAfterSeconds') ?? 120) * 1000;
    this.requeueTimers.set(userId, setTimeout(() => {
      this.requeueTimers.delete(userId);
      this.requeueWaiting(userId).catch((e) => this.log.error(e));
    }, ms));
  }

  private wasInHours: boolean | null = null;

  /** Safety net: anything left in the queue gets another chance periodically; also starts the shift (FR-4.13). */
  @Interval(30_000)
  async periodicDrain() {
    const now = this.inHours();
    if (now !== this.wasInHours && this.wasInHours !== null) this.log.log(now ? 'Bắt đầu giờ làm việc — phân lại hàng đợi' : 'Hết giờ làm việc — ngừng tự động phân');
    this.wasInHours = now;
    await this.drainQueue();
  }

  // ---------- core ----------

  private strategy() {
    return STRATEGIES[this.settings.get('routing.strategy')] ?? STRATEGIES.least_load;
  }

  /** Module 1 "Theo vòng + tỉ lệ điểm" (tiered) or module 2 "Rải đều" (spread): both use connected ONLINE/BUSY/AWAY sales. */
  private mode(): 'tiered' | 'spread' | null {
    const v = this.settings.get('routing.strategy');
    return v === 'tiered' || v === 'spread' ? v : null;
  }
  private tiered() { return this.mode() !== null; }

  inHours(now = new Date()) { return inWorkHours(this.settings.get('routing.workHours'), now); }

  private candidates() { return this.tiered() ? this.presence.tieredAgents() : this.presence.availableAgents(); }

  // ---------- FR-4.14 / FR-4.15 share accounting ----------
  // module 1: batches of N (routing.fairWindow) weighted by rating; module 2: equal shares, a new count each day
  private batches: Partial<Record<'tiered' | 'spread', Batch>> = {};
  private fairWindow() { return Number(this.settings.get('routing.fairWindow') ?? 0); }
  private window(m: 'tiered' | 'spread') { return m === 'tiered' ? this.fairWindow() : 0; }
  private sharing(m: 'tiered' | 'spread') { return m === 'spread' || this.fairWindow() > 0; }

  private async loadBatch(m: 'tiered' | 'spread'): Promise<Batch> {
    let b = this.batches[m];
    if (!b) {
      const row = await this.settingsRepo.findOneBy({ key: BATCH_KEYS[m] });
      b = (row?.value as Batch) ?? newBatch();
    }
    if (m === 'spread' && vnDay(new Date(b.startedAt)) !== vnDay(new Date())) b = newBatch(); // a fresh count every day
    this.batches[m] = b;
    return b;
  }

  private async saveBatch(m: 'tiered' | 'spread', b: Batch) {
    this.batches[m] = b;
    await this.settingsRepo.save({ key: BATCH_KEYS[m], value: b });
  }

  async fairness() {
    const m = this.mode() ?? 'tiered';
    const b = await this.loadBatch(m);
    const agents = (await this.presence.tieredAgents()).map((c) => ({ ...c, score: this.scoring.score(c.userId) }));
    const known = new Set(agents.map((a) => a.userId));
    const others = Object.keys(b.real ?? {}).filter((id) => !known.has(id));
    const away = others.length ? await this.users.findBy({ id: In(others) }) : [];
    const equal = m === 'spread';
    // module 2 has no fixed batch: the target is an equal part of what was handed out today
    const window = m === 'tiered' ? this.fairWindow() : b.total;
    return {
      mode: this.mode(), enabled: this.tiered() && this.sharing(m), window, total: b.total, startedAt: b.startedAt,
      rows: [
        ...batchReport(b, agents, window, equal),
        ...away.map((u) => ({ userId: u.id, name: u.name, status: 'OFFLINE', score: this.scoring.score(u.id), received: b.real?.[u.id] ?? 0, target: 0, sharePercent: 0 })),
      ],
    };
  }

  async resetBatch() { const m = this.mode() ?? 'tiered'; await this.saveBatch(m, newBatch()); return this.fairness(); }

  private async choose(conv: Conversation, candidates: AgentLoad[]): Promise<AgentLoad | null> {
    const m = this.mode();
    if (m) {
      const scored = candidates.map((c) => ({ ...c, score: this.scoring.score(c.userId) }));
      const equal = m === 'spread';
      let batch: Batch | null = null;
      if (this.sharing(m)) {
        batch = levelBatch(await this.loadBatch(m), scored, equal);
        this.batches[m] = batch;
      }
      // module 2: one round only — up to routing.spreadCap conversations waiting for the sale's reply
      const tiers = equal ? [this.settings.get('routing.spreadCap')] : this.settings.get('routing.tiers');
      return pickTiered(scored, tiers, conv.contact?.lastAssigneeId, batch, equal)?.agent ?? null;
    }
    const sticky = conv.contact?.lastAssigneeId && candidates.find((c) => c.userId === conv.contact.lastAssigneeId);
    if (sticky) return sticky; // FR-4.2
    return this.strategy().pick(candidates.map((c) => ({ ...c, score: this.scoring.score(c.userId) }))); // FR-4.3, FR-4.10
  }

  /** Must be called inside the mutex. */
  private async autoAssign(conv: Conversation): Promise<boolean> {
    // outside working hours nobody is assigned: the conversation waits (Meta AI answers) until the shift starts
    const agent = this.inHours() ? await this.choose(conv, await this.candidates()) : null;
    if (!agent) {
      if (conv.status !== 'QUEUED' || conv.assigneeId) {
        const prev = conv.assigneeId;
        await this.convs.update({ id: conv.id }, { status: 'QUEUED', assigneeId: null, queuedAt: new Date() });
        this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id, previousAssigneeId: prev });
      }
      return false;
    }
    await this.applyAssignment(conv, agent.userId, null);
    const m = this.mode();
    if (m && this.sharing(m)) await this.saveBatch(m, recordBatch(await this.loadBatch(m), agent.userId, this.window(m)));
    return true;
  }

  private async applyAssignment(conv: Conversation, userId: string, actor: AuthUser | null) {
    const user = await this.users.findOneBy({ id: userId });
    if (!user || !user.isActive) throw new BadRequestException('Nhân viên không hợp lệ');
    const prev = conv.assigneeId;
    // FR-4.12 — a manual transfer keeps the current state; an auto-assigned conversation is waiting for this sale only
    // when the customer actually wrote and no sale answered yet (a thread holding only the page's messages is not)
    const salePending = actor ? conv.salePending || conv.awaitingReply : conv.salePending;
    // FR-2.1 — unread means "the assignee has not seen it": a new assignee has not, whoever read it before (another
    // sale, an admin) or whoever answered (Meta AI, Business Suite) — unless they take it themselves while looking at it
    const unread = prev !== userId && actor?.id !== userId && conv.unreadCount === 0 ? { unreadCount: 1 } : {};
    await this.convs.update({ id: conv.id }, { assigneeId: userId, status: 'OPEN', queuedAt: null, salePending, ...unread });
    await this.users.update({ id: userId }, { lastAssignedAt: new Date() });
    await this.contacts.update({ id: conv.contactId }, { lastAssigneeId: userId });
    const text = actor && actor.id !== userId
      ? `${actor.name} đã chuyển cuộc trò chuyện cho ${user.name}`
      : actor ? `${user.name} đã nhận cuộc trò chuyện` : `Đã tự động giao cho ${user.name}`;
    await addSystemMessage(this.messages, this.events, conv.id, text);
    await this.audit.log(actor?.id ?? null, actor ? 'conversation.transfer' : 'conversation.auto_assign', 'conversation', conv.id, { from: prev, to: userId });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id, previousAssigneeId: prev });
    this.log.log(`conv ${conv.id} → ${user.name}`);
  }

  /** FR-4.4 — FIFO queue drained while agents have capacity. */
  async drainQueue() {
    if (!this.settings.get('routing.autoAssign') || !this.inHours()) return;
    await this.mutex.runExclusive(async () => {
      for (let i = 0; i < 200; i++) {
        const next = await this.convs.findOne({ where: { status: 'QUEUED' }, relations: { contact: true }, order: { queuedAt: 'ASC' } });
        if (!next) return;
        if (!(await this.autoAssign(next))) return;
      }
    }).catch((e) => this.log.error(e));
  }

  private async requeueWaiting(userId: string) {
    const user = await this.users.findOneBy({ id: userId });
    if (this.tiered() ? !user || this.presence.effective(user) !== 'OFFLINE' : await this.presence.isAvailable(userId)) return;
    // FR-9.4 / FR-9.5 — chats of a Zalo number / Telegram account pinned to a sale stay with that sale even while they are offline
    const waiting = (await this.convs.find({ where: [
      { assigneeId: userId, status: 'OPEN', awaitingReply: true },
      { assigneeId: userId, status: 'OPEN', salePending: true },
    ], relations: { page: true } })).filter((c) => c.channel !== 'TELEGRAM' && !(OWNED_CHANNELS.includes(c.channel) && c.page?.ownerUserId));
    for (const c of waiting) {
      await this.convs.update({ id: c.id }, { status: 'QUEUED', assigneeId: null, queuedAt: new Date() });
      await addSystemMessage(this.messages, this.events, c.id, `${user?.name ?? 'Nhân viên'} không trực tuyến — trả về hàng đợi`);
      this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: c.id, previousAssigneeId: userId });
    }
    if (waiting.length) {
      await this.audit.log(null, 'conversation.requeue', 'user', userId, { count: waiting.length });
      await this.drainQueue();
    }
  }

  // ---------- manual operations (FR-4.6) ----------

  async transfer(conversationId: string, toUserId: string, actor: AuthUser) {
    await this.mutex.runExclusive(async () => {
      const conv = await this.convs.findOneBy({ id: conversationId });
      if (!conv) throw new NotFoundException();
      // spec: FR-4.6 — only admins (Admin / Super Admin) hand conversations over; sales cannot transfer
      if (!isAdmin(actor)) throw new ForbiddenException('Chỉ admin được chuyển khách cho nhân viên khác');
      if (conv.channel === 'TELEGRAM') throw new ForbiddenException('Hội thoại Telegram thuộc chủ tài khoản, không chuyển được'); // FR-9.5
      await this.applyAssignment(conv, toUserId, actor);
    });
  }

  async claim(conversationId: string, actor: AuthUser) {
    await this.mutex.runExclusive(async () => {
      const conv = await this.convs.findOneBy({ id: conversationId });
      if (!conv) throw new NotFoundException();
      // spec: FR-4.6 — sales never take customers themselves; only routing (or an admin) assigns
      if (!isAdmin(actor)) throw new ForbiddenException('Nhân viên không tự nhận khách — chờ hệ thống chia');
      if (conv.channel === 'TELEGRAM' && conv.assigneeId !== actor.id) throw new ForbiddenException(); // FR-9.5
      await this.applyAssignment(conv, actor.id, actor);
    });
  }
}

@Roles('ADMIN')
@Controller('routing')
export class RoutingController {
  constructor(private readonly routing: RoutingService) {}
  /** FR-4.14 — this batch: how many customers each sale got vs their share by rating. */
  @Get('fairness') fairness() { return this.routing.fairness(); }
  @Post('fairness/reset') reset() { return this.routing.resetBatch(); }
}
