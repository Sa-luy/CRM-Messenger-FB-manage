import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { MoreThanOrEqual, Repository } from 'typeorm';
import { AgentDailyStat, Conversation, Message } from '../../database/entities';
import { Events, MessageCreatedEvent } from '../../common/events';
import { PresenceService } from '../presence/presence.service';
import { AgentScore, SCORE_RULES, StatTotals, computeScore, dayKey } from './score.formula';

type Counter = 'onlineSeconds' | 'replyCount' | 'replySecondsSum';

/** spec: FR-10 — records online time & reply speed, keeps a score cache for routing (FR-4.10). */
@Injectable()
export class ScoringService implements OnModuleInit {
  private readonly log = new Logger(ScoringService.name);
  private cache = new Map<string, AgentScore>();
  /** FR-6.8 → FR-4.10: this month's rating (% of max points) from the staff-rating board; used for routing when present. */
  private rating = new Map<string, { percent: number; total: number; grade: string }>();
  /** conversationId → time of the first customer message not yet answered (in-memory; single process). */
  private waiting = new Map<string, number>();

  constructor(
    @InjectRepository(AgentDailyStat) private readonly stats: Repository<AgentDailyStat>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly presence: PresenceService,
  ) {}

  async onModuleInit() { await this.refresh(); }

  @Interval(60_000)
  async tick() {
    try { await this.sampleOnline(60); await this.refresh(); } catch (e: any) { this.log.error(e?.stack ?? e); }
  }

  /** FR-10.1 — connected agents in ONLINE/BUSY earn online time. */
  async sampleOnline(seconds: number) {
    for (const p of await this.presence.list()) {
      if (p.status === 'ONLINE' || p.status === 'BUSY') { await this.add(p.id, { onlineSeconds: seconds }); await this.addHour(p.id, seconds); }
    }
  }

  @OnEvent(Events.MESSAGE_CREATED, { async: true })
  async onMessage(e: MessageCreatedEvent) {
    try {
      const m = await this.messages.findOneBy({ id: e.messageId });
      if (!m) return;
      const at = new Date(m.createdAt).getTime();
      if (m.senderType === 'CUSTOMER') {
        if (this.waiting.has(m.conversationId)) return;
        // FR-9.5 — Telegram chats are internal, not customers: no reply-speed score
        const conv = await this.messages.manager.findOne(Conversation, { where: { id: m.conversationId }, select: { id: true, channel: true } });
        if (conv?.channel !== 'TELEGRAM') this.waiting.set(m.conversationId, at);
      } else if (m.senderType === 'AGENT') {
        const since = this.waiting.get(m.conversationId);
        if (since === undefined) return;
        this.waiting.delete(m.conversationId);
        if (!m.senderUserId) return; // answered from Meta Business Suite: customer no longer waiting, nobody credited
        const secs = Math.min(Math.max(0, Math.round((at - since) / 1000)), SCORE_RULES.replyCapSeconds);
        await this.add(m.senderUserId, { replyCount: 1, replySecondsSum: secs });
      }
    } catch (err: any) { this.log.error(err?.stack ?? err); }
  }

  async add(userId: string, inc: Partial<Record<Counter, number>>, day = dayKey()) {
    await this.stats.createQueryBuilder().insert().into(AgentDailyStat)
      .values({ userId, day, onlineSeconds: 0, replyCount: 0, replySecondsSum: 0 }).orIgnore().execute();
    for (const [col, n] of Object.entries(inc)) if (n) await this.stats.increment({ userId, day }, col, n);
  }

  /** Online seconds per hour of day, for the "main working hours" report. */
  async addHour(userId: string, seconds: number, now = Date.now()) {
    const day = dayKey(now);
    const h = new Date(now + 7 * 3600_000).getUTCHours();
    const row = await this.stats.findOneBy({ userId, day });
    if (!row) return;
    const hours = row.hours?.length === 24 ? row.hours : Array(24).fill(0);
    hours[h] += seconds;
    await this.stats.update({ userId, day }, { hours });
  }

  async refresh() {
    const from = dayKey(Date.now() - (SCORE_RULES.windowDays - 1) * 86400_000);
    const rows = await this.stats.find({ where: { day: MoreThanOrEqual(from) } });
    const totals = new Map<string, StatTotals>();
    for (const r of rows) {
      const t = totals.get(r.userId) ?? { onlineSeconds: 0, replyCount: 0, replySecondsSum: 0 };
      t.onlineSeconds += r.onlineSeconds; t.replyCount += r.replyCount; t.replySecondsSum += r.replySecondsSum;
      totals.set(r.userId, t);
    }
    this.cache = new Map([...totals].map(([id, t]) => [id, computeScore(t)]));
  }

  get(userId: string): AgentScore {
    return this.cache.get(userId) ?? computeScore({ onlineSeconds: 0, replyCount: 0, replySecondsSum: 0 });
  }

  setRating(rows: { userId: string; percent: number; total: number; grade: string }[]) {
    this.rating = new Map(rows.map((r) => [r.userId, { percent: r.percent, total: r.total, grade: r.grade }]));
  }

  /** Routing score 0–100: the monthly rating (Chấm điểm) when the person is on the board, else the 7-day online+speed score. */
  score(userId: string) { return this.rating.get(userId)?.percent ?? this.get(userId).score; }

  async list() {
    await this.refresh();
    return (await this.presence.list()).map((u) => {
      const r = this.rating.get(u.id);
      return { userId: u.id, name: u.name, ...this.get(u.id), ...(r ? { score: r.percent, ratingTotal: r.total, grade: r.grade, source: 'rating' as const } : { source: 'legacy' as const }) };
    });
  }
}
