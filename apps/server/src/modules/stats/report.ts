import { BadRequestException, Controller, Get, Injectable, Query } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Not, Repository } from 'typeorm';

/** FR-9.5 — Telegram chats are internal (no customers): kept out of the customer numbers. */
const NOT_TG = Not('TELEGRAM' as const);
import { AgentDailyStat, AuditLog, Contact, Conversation, Lead, LeadExtraction, Message, User } from '../../database/entities';
import { Roles } from '../../common/auth.decorators';
import { PresenceService } from '../presence/presence.service';
import { ScoringService } from '../scoring/scoring.service';

export type Period = 'day' | 'week' | 'month' | 'year';
const VN = 7 * 3600_000; // Asia/Ho_Chi_Minh, UTC+7, no DST

/** Current period in Vietnam time → [start, end) as real instants + bucket boundaries & labels. */
export function periodRange(period: Period, now = Date.now()) {
  const v = new Date(now + VN); // "wall clock" in VN, read with getUTC*
  const y = v.getUTCFullYear(), m = v.getUTCMonth(), d = v.getUTCDate();
  const at = (yy: number, mm: number, dd: number, hh = 0) => Date.UTC(yy, mm, dd, hh) - VN;
  const buckets: { start: number; label: string }[] = [];
  let start: number, end: number;
  const dm = (t: number) => { const x = new Date(t + VN); return `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}`; };
  if (period === 'day') {
    start = at(y, m, d); end = at(y, m, d + 1);
    for (let h = 0; h < 24; h++) buckets.push({ start: at(y, m, d, h), label: `${h}h` });
  } else if (period === 'week') {
    const dow = (v.getUTCDay() + 6) % 7; // Monday = 0
    start = at(y, m, d - dow); end = at(y, m, d - dow + 7);
    const names = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
    for (let i = 0; i < 7; i++) { const s = at(y, m, d - dow + i); buckets.push({ start: s, label: `${names[i]} ${dm(s)}` }); }
  } else if (period === 'month') {
    start = at(y, m, 1); end = at(y, m + 1, 1);
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    for (let i = 1; i <= days; i++) { const s = at(y, m, i); buckets.push({ start: s, label: dm(s) }); }
  } else {
    start = at(y, 0, 1); end = at(y + 1, 0, 1);
    for (let i = 0; i < 12; i++) buckets.push({ start: at(y, i, 1), label: `T${i + 1}` });
  }
  return { start, end, buckets };
}

/** Index of the bucket a timestamp falls into (buckets sorted ascending). */
export function bucketOf(t: number, buckets: { start: number }[]) {
  let i = buckets.length - 1;
  while (i > 0 && t < buckets[i].start) i--;
  return i;
}

const ts = (d: Date | string) => new Date(d).getTime();
const dayOf = (t: number) => new Date(t + VN).toISOString().slice(0, 10);

/** Inclusive VN date range 'YYYY-MM-DD'..'YYYY-MM-DD' (default: current month) → instants + day keys. */
export function dayRange(from?: string, to?: string, now = Date.now()) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = dayOf(now);
  const f = from && re.test(from) ? from : `${today.slice(0, 8)}01`;
  const t = to && re.test(to) ? to : today;
  const start = Date.parse(`${f}T00:00:00Z`) - VN;
  const end = Date.parse(`${t}T00:00:00Z`) - VN + 86400_000;
  if (!(end > start)) throw new BadRequestException('Khoảng ngày không hợp lệ');
  if (end - start > 400 * 86400_000) throw new BadRequestException('Khoảng ngày tối đa ~1 năm');
  const days: string[] = [];
  for (let x = start; x < end; x += 86400_000) days.push(dayOf(x));
  return { from: f, to: t, start, end, days };
}

/** spec: FR-6.6 */
@Injectable()
export class ReportService {
  constructor(
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    @InjectRepository(AuditLog) private readonly audits: Repository<AuditLog>,
    @InjectRepository(LeadExtraction) private readonly extractions: Repository<LeadExtraction>,
    @InjectRepository(AgentDailyStat) private readonly stats: Repository<AgentDailyStat>,
    private readonly presence: PresenceService,
    private readonly scoring: ScoringService,
  ) {}

  async report(period: Period) {
    const { start, end, buckets } = periodRange(period);
    const range = Between(new Date(start), new Date(end - 1));
    const [created, closed, newContacts, leads, queued, waiting, agents] = await Promise.all([
      this.convs.find({ where: { createdAt: range, channel: NOT_TG }, relations: { labels: true },
        select: { id: true, createdAt: true, status: true, adId: true, assigneeId: true, firstResponseAt: true, labels: { id: true, name: true, color: true } } }),
      this.convs.find({ where: { closedAt: range, channel: NOT_TG }, select: { id: true, closedAt: true, closedById: true } }),
      this.contacts.count({ where: { createdAt: range, channel: NOT_TG } }),
      this.leads.find({ where: { createdAt: range }, select: { id: true, createdAt: true, ownerId: true, source: true } }),
      this.convs.count({ where: { status: 'QUEUED' } }),
      this.convs.count({ where: { status: 'OPEN', awaitingReply: true, channel: NOT_TG } }),
      this.presence.list(),
    ]);

    const firstResp = (list: Conversation[]) => {
      const r = list.filter((c) => c.firstResponseAt);
      return r.length ? Math.round(r.reduce((s, c) => s + (ts(c.firstResponseAt!) - ts(c.createdAt)), 0) / r.length / 1000) : null;
    };

    const trend = buckets.map((b) => ({ label: b.label, conversations: 0, leads: 0, closed: 0 }));
    for (const c of created) trend[bucketOf(ts(c.createdAt), buckets)].conversations++;
    for (const l of leads) trend[bucketOf(ts(l.createdAt), buckets)].leads++;
    for (const c of closed) trend[bucketOf(ts(c.closedAt!), buckets)].closed++;

    const byStatus = { OPEN: 0, QUEUED: 0, DONE: 0, OTHER: 0 };
    for (const c of created) {
      if (c.status === 'OPEN' || c.status === 'QUEUED' || c.status === 'DONE') byStatus[c.status]++;
      else byStatus.OTHER++;
    }
    const fromAds = created.filter((c) => c.adId).length;

    const labelCount = new Map<string, { id: string; name: string; color: string; count: number }>();
    for (const c of created) for (const l of c.labels ?? []) {
      const e = labelCount.get(l.id) ?? { id: l.id, name: l.name, color: l.color, count: 0 };
      e.count++; labelCount.set(l.id, e);
    }
    const unlabeled = created.filter((c) => !c.labels?.length).length;

    const team = agents.map((a) => {
      const mine = created.filter((c) => c.assigneeId === a.id);
      const sc = this.scoring.get(a.id);
      return {
        id: a.id, name: a.name, status: a.status, open: a.open, max: a.max,
        conversations: mine.length,
        closed: closed.filter((c) => c.closedById === a.id).length,
        leads: leads.filter((l) => l.ownerId === a.id).length,
        avgFirstResponseSec: firstResp(mine),
        score: sc.score, onlineHours: sc.onlineHours, avgReplySeconds: sc.avgReplySeconds,
      };
    }).sort((x, y) => y.conversations - x.conversations || y.score - x.score);

    return {
      period, start: new Date(start), end: new Date(end),
      totals: {
        conversations: created.length, newCustomers: newContacts, leads: leads.length, closed: closed.length,
        needsAttention: queued + waiting, queued, waiting, avgFirstResponseSec: firstResp(created),
      },
      trend,
      byStatus,
      bySource: { ads: fromAds, organic: created.length - fromAds },
      topLabels: [...labelCount.values()].sort((a, b) => b.count - a.count).slice(0, 10),
      unlabeled,
      team,
    };
  }

  private async staff(agentId?: string) {
    const all = await this.users.find({ order: { name: 'ASC' } });
    return agentId ? all.filter((u) => u.id === agentId) : all;
  }

  /** Tab "Hiệu suất nhân viên" — messages sent, assignments, resolved, reply speed, day × agent matrix. */
  async agents(q: { from?: string; to?: string; agentId?: string }) {
    const r = dayRange(q.from, q.to);
    const range = Between(new Date(r.start), new Date(r.end - 1));
    const people = await this.staff(q.agentId);
    const ids = people.map((p) => p.id);
    if (!ids.length) return { from: r.from, to: r.to, totals: { messages: 0, assigned: 0, resolved: 0, activeAgents: 0 }, agents: [], days: [] };
    const [msgs, assigns, closed, stats] = await Promise.all([
      this.messages.find({ where: { createdAt: range, senderType: 'AGENT', senderUserId: In(ids) }, select: { id: true, createdAt: true, senderUserId: true } }),
      this.audits.find({ where: { createdAt: range, entity: 'conversation', action: In(['conversation.auto_assign', 'conversation.transfer']) }, select: { id: true, data: true } }),
      this.convs.find({ where: { closedAt: range, closedById: In(ids) }, select: { id: true, closedById: true } }),
      this.stats.find({ where: { day: Between(r.from, r.to), userId: In(ids) } }),
    ]);
    const count = <T>(list: T[], key: (x: T) => string | null | undefined) => {
      const m = new Map<string, number>(); for (const x of list) { const k = key(x); if (k) m.set(k, (m.get(k) ?? 0) + 1); } return m;
    };
    const msgBy = count(msgs, (m) => m.senderUserId);
    const asgBy = count(assigns, (a) => (a.data as { to?: string } | null)?.to);
    const doneBy = count(closed, (c) => c.closedById);
    const reply = new Map<string, { n: number; s: number }>();
    for (const st of stats) { const e = reply.get(st.userId) ?? { n: 0, s: 0 }; e.n += st.replyCount; e.s += st.replySecondsSum; reply.set(st.userId, e); }

    const agents = people.map((p) => {
      const assigned = asgBy.get(p.id) ?? 0, resolved = doneBy.get(p.id) ?? 0, rp = reply.get(p.id);
      return {
        id: p.id, name: p.name, role: p.role, messages: msgBy.get(p.id) ?? 0, assigned, resolved,
        resolveRate: assigned ? Math.round((resolved / assigned) * 100) : null,
        avgReplySeconds: rp?.n ? Math.round(rp.s / rp.n) : null,
      };
    }).filter((a) => q.agentId || a.messages || a.assigned || a.resolved)
      .sort((a, b) => b.messages - a.messages || b.assigned - a.assigned);

    const matrix = new Map<string, Record<string, number>>();
    for (const m of msgs) {
      const d = dayOf(ts(m.createdAt)); const row = matrix.get(d) ?? {};
      row[m.senderUserId!] = (row[m.senderUserId!] ?? 0) + 1; matrix.set(d, row);
    }
    return {
      from: r.from, to: r.to,
      totals: {
        messages: msgs.length, assigned: agents.reduce((s, a) => s + a.assigned, 0),
        resolved: agents.reduce((s, a) => s + a.resolved, 0), activeAgents: agents.filter((a) => a.messages || a.assigned).length,
      },
      agents,
      days: [...r.days].reverse().filter((d) => matrix.has(d)).map((d) => ({ day: d, counts: matrix.get(d)! })),
    };
  }

  /** Tab "Khách có SĐT theo ngày" — first time a phone number was captured per conversation. */
  async phones(q: { from?: string; to?: string; agentId?: string }) {
    const r = dayRange(q.from, q.to);
    const rows = await this.extractions.find({
      where: { phoneAt: Between(new Date(r.start), new Date(r.end - 1)), ...(q.agentId ? { phoneAgentId: q.agentId } : {}) },
      select: { conversationId: true, phoneAt: true, phoneAgentId: true },
    });
    const byDay = new Map<string, number>();
    for (const x of rows) { const d = dayOf(ts(x.phoneAt!)); byDay.set(d, (byDay.get(d) ?? 0) + 1); }
    const activeDays = byDay.size;
    return {
      from: r.from, to: r.to, total: rows.length, activeDays,
      avgPerDay: activeDays ? Math.round((rows.length / activeDays) * 10) / 10 : 0,
      days: r.days.filter((d) => d <= dayOf(Date.now())).map((d) => ({ day: d, count: byDay.get(d) ?? 0 })),
    };
  }

  /** Tab "Thời lượng online" — from agent_daily_stats (sampled every minute). */
  async online(q: { from?: string; to?: string; agentId?: string }) {
    const r = dayRange(q.from, q.to);
    const people = await this.staff(q.agentId);
    const stats = await this.stats.find({ where: { day: Between(r.from, r.to), ...(q.agentId ? { userId: q.agentId } : {}) } });
    return {
      from: r.from, to: r.to,
      agents: people.map((p) => {
        const mine = stats.filter((s) => s.userId === p.id && s.onlineSeconds > 0);
        const total = mine.reduce((s, x) => s + x.onlineSeconds, 0);
        const hours = Array(24).fill(0) as number[];
        for (const x of mine) (x.hours ?? []).forEach((v, i) => { hours[i] += v; });
        const peak = hours.some((v) => v > 0) ? hours.indexOf(Math.max(...hours)) : null;
        return { id: p.id, name: p.name, role: p.role, onlineSeconds: total, activeDays: mine.length, avgPerDaySeconds: mine.length ? Math.round(total / mine.length) : 0, peakHour: peak, hours };
      }).filter((a) => q.agentId || a.onlineSeconds > 0).sort((a, b) => b.onlineSeconds - a.onlineSeconds),
    };
  }
}

@Controller('stats')
export class ReportController {
  constructor(private readonly svc: ReportService) {}

  @Roles('ADMIN') @Get('report')
  report(@Query('period') period: string = 'month') {
    if (!['day', 'week', 'month', 'year'].includes(period)) throw new BadRequestException('period: day|week|month|year');
    return this.svc.report(period as Period);
  }

  @Roles('ADMIN') @Get('agents')
  agents(@Query() q: { from?: string; to?: string; agentId?: string }) { return this.svc.agents(q); }

  @Roles('ADMIN') @Get('phones')
  phones(@Query() q: { from?: string; to?: string; agentId?: string }) { return this.svc.phones(q); }

  @Roles('ADMIN') @Get('online')
  online(@Query() q: { from?: string; to?: string; agentId?: string }) { return this.svc.online(q); }
}
