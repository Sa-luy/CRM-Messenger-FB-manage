import { BadRequestException, Controller, Get, Injectable, Logger, Module, Post, Query } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Interval } from '@nestjs/schedule';
import { Between, In, Repository } from 'typeorm';
import { AgentDailyStat, Alert, AuditLog, Conversation, DailyReport, User } from '../../database/entities';
import { AuthUser, CurrentUser, Roles, isAdmin } from '../../common/auth.decorators';
import { SettingsService } from '../settings/settings.service';
import { StatsModule } from '../stats/stats.module';
import { RatingService } from '../stats/rating';
import { dayRange } from '../stats/report';
import { avgWait, onTimeRate } from '../stats/reply-quality';
import { AlertService, AlertsModule } from '../alerts/alerts.module';
import { duration, explainCriterion, shareVerdict, speedVerdict } from './explain';

const VN = 7 * 3600_000;
const vnDay = (t = Date.now()) => new Date(t + VN).toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const MODE_NAME: Record<string, string> = {
  tiered: 'Module 1 — Theo vòng + tỉ lệ điểm', spread: 'Module 2 — Rải đều',
  least_load: 'Ít việc nhất trước', round_robin: 'Xoay vòng', score: 'Theo điểm',
};

export interface ReportRow {
  userId: string; name: string; received: number; target: number; sharePercent: number; shareNote: string;
  onlineSeconds: number; speed: string; speedWhy: string;
  turns: number; onTimeRate: number | null; avgWaitSeconds: number | null; late: number; aiFirst: number; unanswered: number;
  alerts: { wait: number; backlog: number };
  rating: { total: number; maxTotal: number; percent: number; grade: string; rank: number; lines: string[] };
}

/**
 * spec: FR-6.10 — end-of-day fairness report for both routing modules: per sale, customers received vs the
 * target (share by rating in module 1, equal share in module 2), reply speed, alerts, and the month's rating
 * with the reason behind every criterion's points. Saved per day; sent to admins in the app (and Telegram later).
 */
@Injectable()
export class DailyReportService {
  private readonly log = new Logger(DailyReportService.name);
  private running = false;

  constructor(
    @InjectRepository(DailyReport) private readonly reports: Repository<DailyReport>,
    @InjectRepository(AuditLog) private readonly audits: Repository<AuditLog>,
    @InjectRepository(AgentDailyStat) private readonly stats: Repository<AgentDailyStat>,
    @InjectRepository(Alert) private readonly alertsRepo: Repository<Alert>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly rating: RatingService,
    private readonly settings: SettingsService,
    private readonly alerts: AlertService,
  ) {}

  /** When today's report is due (VN 'HH:MM'): the set time, else 5 minutes after the shift ends, else 23:00. */
  dueAt(day = vnDay()): number {
    const cfg = this.settings.get('report.daily');
    const wh = this.settings.get('routing.workHours');
    let at = cfg.at;
    if (!at) {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      const [sh, sm] = wh.start.split(':').map(Number), [eh, em] = wh.end.split(':').map(Number);
      const endMin = eh * 60 + em;
      at = wh.enabled && wh.days.includes(weekday) && endMin > sh * 60 + sm && endMin + 5 < 24 * 60
        ? `${String(Math.floor((endMin + 5) / 60)).padStart(2, '0')}:${String((endMin + 5) % 60).padStart(2, '0')}` : '23:00';
    }
    return Date.parse(`${day}T${at}:00Z`) - VN;
  }

  @Interval(60_000)
  async tick() {
    if (this.running || !this.settings.get('report.daily').enabled) return;
    const day = vnDay();
    if (Date.now() < this.dueAt(day) || (await this.reports.exist({ where: { day } }))) return;
    this.running = true;
    try { await this.publish(day); } catch (e) { this.log.error(e?.stack ?? e); } finally { this.running = false; }
  }

  async publish(day: string) {
    const rep = await this.build(day);
    await this.reports.save({ day, mode: rep.mode, data: rep, text: rep.text, sentAt: new Date() });
    await this.alerts.raise(null, 'REPORT', `Báo cáo cuối ngày ${day.split('-').reverse().join('/')}`,
      `${rep.summary} Xem chi tiết ở Chấm điểm → Báo cáo ngày.`, null, rep.text);
    this.log.log(`daily report ${day} sent`);
    return rep;
  }

  async build(day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequestException('Ngày dạng YYYY-MM-DD');
    const r = dayRange(day, day);
    const range = Between(new Date(r.start), new Date(r.end - 1));
    const month = day.slice(0, 7);
    const monthStart = dayRange(`${month}-01`, day).start;
    const mode = this.settings.get('routing.strategy');
    const waitMinutes = this.settings.get('alerts').waitMinutes;

    const [assigns, daily, alerts, today, monthQ, board, queuedNow] = await Promise.all([
      this.audits.find({ where: { createdAt: range, action: 'conversation.auto_assign' }, select: { data: true } }),
      this.stats.find({ where: { day } }),
      this.alertsRepo.find({ where: { createdAt: range, kind: In(['WAIT', 'BACKLOG', 'QUEUE']) }, select: { userId: true, kind: true } }),
      this.rating.quality(r.start, r.end),
      this.rating.quality(monthStart, r.end),
      this.rating.board(month, { id: '', role: 'ADMIN', name: 'system', email: '' }),
      this.convs.count({ where: { status: 'QUEUED' } }),
    ]);
    const received = new Map<string, number>();
    for (const a of assigns) { const to = (a.data as { to?: string } | null)?.to; if (to) received.set(to, (received.get(to) ?? 0) + 1); }
    const online = new Map(daily.map((d) => [d.userId, d.onlineSeconds]));
    const count = (uid: string, kind: string) => alerts.filter((a) => a.userId === uid && a.kind === kind).length;

    // everyone on the rating board who worked today (online, got customers or answered someone)
    const rows = board.rows.filter((b) => (online.get(b.userId) ?? 0) > 0 || received.has(b.userId) || today.has(b.userId));
    const sharers = rows.filter((b) => (online.get(b.userId) ?? 0) > 0);
    const pool = sharers.length ? sharers : rows;
    const w = (b: { percent: number }) => (mode === 'spread' ? 1 : Math.max(1, b.percent));
    const sumW = pool.reduce((s, b) => s + w(b), 0);
    const total = [...received.values()].reduce((s, n) => s + n, 0);
    const avgOnline = pool.length ? pool.reduce((s, b) => s + (online.get(b.userId) ?? 0), 0) / pool.length : 0;

    const out: ReportRow[] = rows.map((b) => {
      const got = received.get(b.userId) ?? 0;
      const inPool = pool.includes(b);
      const target = inPool && sumW ? Math.round((total * w(b)) / sumW) : 0;
      const q = today.get(b.userId);
      const sv = speedVerdict(q, waitMinutes);
      return {
        userId: b.userId, name: b.name, received: got, target,
        sharePercent: inPool && sumW ? Math.round((1000 * w(b)) / sumW) / 10 : 0,
        shareNote: shareVerdict(got, target, { onlineSeconds: online.get(b.userId) ?? 0, avgOnlineSeconds: avgOnline, backlogAlerts: count(b.userId, 'BACKLOG'), late: q?.late ?? 0 }),
        onlineSeconds: online.get(b.userId) ?? 0, speed: sv.speed, speedWhy: sv.why,
        turns: q?.turns ?? 0, onTimeRate: onTimeRate(q), avgWaitSeconds: avgWait(q), late: q?.late ?? 0, aiFirst: q?.aiFirst ?? 0, unanswered: q?.unanswered ?? 0,
        alerts: { wait: count(b.userId, 'WAIT'), backlog: count(b.userId, 'BACKLOG') },
        rating: {
          total: b.total, maxTotal: board.maxTotal, percent: b.percent, grade: b.grade, rank: b.rank,
          lines: board.criteria.map((c) => explainCriterion(c as never, b.cells[c.id], monthQ.get(b.userId), waitMinutes)),
        },
      };
    }).sort((a, b) => b.received - a.received);

    const queueAlerts = alerts.filter((a) => a.kind === 'QUEUE').length;
    const summary = `${total} khách được chia cho ${rows.length} sale (${MODE_NAME[mode] ?? mode}); ${queuedNow} khách đang chờ trong hàng đợi.`;
    const rep = { day, mode, modeName: MODE_NAME[mode] ?? mode, waitMinutes, total, queuedNow, queueAlerts, summary, rows: out, text: '' };
    rep.text = this.toText(rep);
    return rep;
  }

  /** Plain text with a little HTML (bold) — the Telegram message. */
  private toText(rep: { day: string; modeName: string; total: number; queuedNow: number; queueAlerts: number; waitMinutes: number; rows: ReportRow[] }) {
    const L: string[] = [];
    L.push(`<b>📊 Báo cáo cuối ngày ${rep.day.split('-').reverse().join('/')}</b>`);
    L.push(`Cách chia: ${esc(rep.modeName)} · ${rep.total} khách được chia · đang chờ: ${rep.queuedNow}${rep.queueAlerts ? ` · ${rep.queueAlerts} lần cảnh báo hàng đợi quá tải` : ''}`);
    for (const r of rep.rows) {
      L.push('');
      L.push(`<b>${esc(r.name)}</b> — nhận ${r.received}/${r.target} khách (${r.sharePercent}%): ${esc(r.shareNote)}`);
      L.push(`Online ${duration(r.onlineSeconds)} · Trả lời: <b>${r.speed}</b> — ${esc(r.speedWhy)}`);
      if (r.alerts.wait || r.alerts.backlog) L.push(`Bị nhắc gấp: ${r.alerts.wait} lần khách chờ quá ${rep.waitMinutes} phút, ${r.alerts.backlog} lần dồn quá nhiều khách`);
      L.push(`Điểm tháng: ${r.rating.total}/${r.rating.maxTotal} (${r.rating.percent}%, ${r.rating.grade}, hạng ${r.rating.rank})`);
      for (const line of r.rating.lines) L.push(`• ${esc(line)}`);
    }
    return L.join('\n');
  }

  async get(day: string | undefined, me: AuthUser, fresh = false) {
    const d = day || vnDay();
    const saved = fresh ? null : await this.reports.findOneBy({ day: d });
    const rep = saved ? { ...(saved.data as object), savedAt: saved.createdAt } as Awaited<ReturnType<DailyReportService['build']>> & { savedAt?: Date } : await this.build(d);
    if (isAdmin(me)) return rep;
    return { ...rep, text: '', rows: rep.rows.filter((r) => r.userId === me.id) }; // a sale sees only their own part
  }

  async days() {
    return (await this.reports.find({ select: { day: true, createdAt: true }, order: { day: 'DESC' }, take: 90 })).map((r) => r.day);
  }
}

@Controller('daily-report')
export class DailyReportController {
  constructor(private readonly svc: DailyReportService) {}
  @Get() get(@Query('day') day: string, @Query('fresh') fresh: string, @CurrentUser() me: AuthUser) { return this.svc.get(day, me, fresh === '1'); }
  @Get('days') days() { return this.svc.days(); }
  /** Build now, save, and send to the admins (alert + Telegram when switched on). */
  @Roles('ADMIN') @Post('send') send(@Query('day') day: string) { return this.svc.publish(day || vnDay()); }
}

@Module({
  imports: [TypeOrmModule.forFeature([DailyReport, AuditLog, AgentDailyStat, Alert, Conversation, User]), StatsModule, AlertsModule],
  controllers: [DailyReportController],
  providers: [DailyReportService],
})
export class DailyReportModule {}
