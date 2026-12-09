import { BadRequestException, Body, Controller, Delete, Get, Injectable, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { Interval } from '@nestjs/schedule';
import { Between, In, Repository } from 'typeorm';
import { ScoringService } from '../scoring/scoring.service';
import { AgentDailyStat, Conversation, Lead, LeadExtraction, Message, RatingCriterion, RatingKind, RatingScore, User } from '../../database/entities';
import { SettingsService } from '../settings/settings.service';
import { inWorkHours } from '../routing/strategies/tiered';
import { onTimeRate, Quality, replyQuality } from './reply-quality';
import { AuthUser, CurrentUser, Roles, isAdmin } from '../../common/auth.decorators';
import { dayRange, ReportService } from './report';

/** Metrics an AUTO criterion can use (all per person, over the month). */
export const RATING_METRICS: Record<string, { label: string; unit: string; lowerIsBetter?: boolean }> = {
  online_hours: { label: 'Số giờ online', unit: 'giờ' },
  active_days: { label: 'Số ngày làm việc (có online)', unit: 'ngày' },
  avg_reply_seconds: { label: 'Thời gian trả lời trung bình', unit: 'giây', lowerIsBetter: true },
  messages: { label: 'Số tin nhắn đã gửi', unit: 'tin' },
  assigned: { label: 'Số hội thoại được giao', unit: 'hội thoại' },
  resolved: { label: 'Số hội thoại đã xử lý xong', unit: 'hội thoại' },
  resolve_rate: { label: 'Tỉ lệ xử lý xong', unit: '%' },
  phones: { label: 'Số khách xin được SĐT', unit: 'khách' },
  leads: { label: 'Số khách tiềm năng', unit: 'khách' },
  // FR-6.8 — efficiency and hand-over quality, not just volume
  phone_rate: { label: 'Tỉ lệ xin được SĐT (trên số khách được giao)', unit: '%' },
  lead_complete_rate: { label: 'Tỉ lệ khách tiềm năng đủ SĐT + địa chỉ + nhu cầu', unit: '%' },
  on_time_rate: { label: 'Tỉ lệ khách được trả lời đúng hạn (trong số phút cảnh báo)', unit: '%' },
  late_replies: { label: 'Số lần để khách chờ quá số phút cảnh báo', unit: 'lần', lowerIsBetter: true },
  ai_first: { label: 'Số khách AI/Meta phải trả lời trước sale', unit: 'khách', lowerIsBetter: true },
};

/** Linear points: `floor` → 0, `target` → full; works both ways (target < floor = lower is better). */
export function autoPoints(value: number | null, max: number, target: number, floor: number) {
  if (value === null || !Number.isFinite(value) || target === floor) return 0;
  const t = (value - floor) / (target - floor);
  return Math.round(max * Math.min(1, Math.max(0, t)) * 10) / 10;
}

export function grade(percent: number) {
  if (percent >= 90) return 'Xuất sắc';
  if (percent >= 75) return 'Tốt';
  if (percent >= 60) return 'Đạt';
  return 'Cần cải thiện';
}

/** 'YYYY-MM' → first/last VN day of that month. */
export function monthDays(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Tháng dạng YYYY-MM');
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

const DEFAULT_CRITERIA: Partial<RatingCriterion>[] = [
  { name: 'Thời gian online', kind: 'AUTO', metric: 'online_hours', maxPoints: 20, target: 160, floor: 0, description: 'Đủ 160 giờ/tháng = điểm tối đa' },
  { name: 'Tốc độ trả lời', kind: 'AUTO', metric: 'avg_reply_seconds', maxPoints: 20, target: 60, floor: 1800, description: '≤ 1 phút = điểm tối đa, ≥ 30 phút = 0 điểm' },
  { name: 'Xin được SĐT khách', kind: 'AUTO', metric: 'phones', maxPoints: 20, target: 50, floor: 0, description: '50 khách/tháng = điểm tối đa' },
  { name: 'Hội thoại xử lý xong', kind: 'AUTO', metric: 'resolved', maxPoints: 10, target: 100, floor: 0 },
  { name: 'Thái độ phục vụ', kind: 'MANUAL', maxPoints: 15, description: 'Quản lý chấm: lịch sự, nhiệt tình, đúng mực' },
  { name: 'Tuân thủ quy trình', kind: 'MANUAL', maxPoints: 15, description: 'Quản lý chấm: kịch bản, báo cáo, nội quy' },
];

class CriterionDto {
  @IsOptional() @IsString() @Length(1, 100) name?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(['AUTO', 'MANUAL']) kind?: RatingKind;
  @IsOptional() @IsIn(Object.keys(RATING_METRICS)) metric?: string;
  @IsOptional() @IsNumber() @Min(0.5) @Max(1000) maxPoints?: number;
  @IsOptional() @IsNumber() target?: number;
  @IsOptional() @IsNumber() floor?: number;
  @IsOptional() @IsNumber() sort?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ManualDto {
  @Matches(/^\d{4}-\d{2}$/) month: string;
  @IsString() userId: string;
  @IsString() criterionId: string;
  @IsOptional() @IsNumber() points?: number | null;
  @IsOptional() @IsString() note?: string;
}

/** spec: FR-6.8 — monthly staff rating from admin-defined criteria (measured + manager-given). */
@Injectable()
export class RatingService implements OnModuleInit {
  constructor(
    @InjectRepository(RatingCriterion) private readonly criteria: Repository<RatingCriterion>,
    @InjectRepository(RatingScore) private readonly scores: Repository<RatingScore>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(AgentDailyStat) private readonly stats: Repository<AgentDailyStat>,
    @InjectRepository(LeadExtraction) private readonly extractions: Repository<LeadExtraction>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    private readonly settings: SettingsService,
    private readonly report: ReportService,
    private readonly scoring: ScoringService,
  ) {}

  async onModuleInit() {
    if (!(await this.criteria.count())) await this.criteria.save(DEFAULT_CRITERIA.map((c, i) => this.criteria.create({ ...c, sort: i })));
    await this.pushToRouting();
  }

  /** Routing "theo điểm" uses this month's rating %; refreshed every minute and after every change. */
  @Interval(60_000)
  async pushToRouting() {
    try {
      const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
      const b = await this.board(month, { id: '', role: 'ADMIN', name: 'system', email: '' });
      this.scoring.setRating(b.rows);
    } catch { /* keep the last values */ }
  }

  listCriteria() { return this.criteria.find({ order: { sort: 'ASC', name: 'ASC' } }); }

  private check(c: Partial<RatingCriterion>) {
    if (c.kind === 'AUTO') {
      if (!c.metric || !RATING_METRICS[c.metric]) throw new BadRequestException('Tiêu chí tự động cần chọn chỉ số đo');
      if (c.target === null || c.target === undefined) throw new BadRequestException('Nhập mức đạt điểm tối đa');
      if ((c.floor ?? 0) === c.target) throw new BadRequestException('Mức 0 điểm phải khác mức điểm tối đa');
    }
  }

  async createCriterion(dto: CriterionDto) {
    if (!dto.name || !dto.kind) throw new BadRequestException('Nhập tên và loại tiêu chí');
    const c = this.criteria.create({
      name: dto.name.trim(), description: dto.description ?? null, kind: dto.kind, maxPoints: dto.maxPoints ?? 10,
      metric: dto.kind === 'AUTO' ? dto.metric ?? null : null,
      target: dto.kind === 'AUTO' ? dto.target ?? null : null,
      floor: dto.kind === 'AUTO' ? dto.floor ?? (RATING_METRICS[dto.metric ?? '']?.lowerIsBetter ? (dto.target ?? 60) * 10 : 0) : null,
      sort: dto.sort ?? (await this.criteria.count()), active: dto.active ?? true,
    });
    this.check(c);
    const saved = await this.criteria.save(c);
    this.pushToRouting();
    return saved;
  }

  async updateCriterion(id: string, dto: CriterionDto) {
    const c = await this.criteria.findOneBy({ id });
    if (!c) throw new NotFoundException();
    Object.assign(c, Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)));
    if (c.kind === 'MANUAL') Object.assign(c, { metric: null, target: null, floor: null });
    this.check(c);
    const saved = await this.criteria.save(c);
    this.pushToRouting();
    return saved;
  }

  async deleteCriterion(id: string) {
    await this.scores.delete({ criterionId: id });
    await this.criteria.delete({ id });
    this.pushToRouting();
    return { ok: true };
  }

  async setManual(dto: ManualDto, actor: AuthUser) {
    monthDays(dto.month);
    const c = await this.criteria.findOneBy({ id: dto.criterionId });
    if (!c || c.kind !== 'MANUAL') throw new BadRequestException('Chỉ chấm tay được tiêu chí loại "Quản lý chấm"');
    if (dto.points === null || dto.points === undefined) {
      await this.scores.delete({ month: dto.month, userId: dto.userId, criterionId: dto.criterionId });
      this.pushToRouting();
      return { ok: true };
    }
    if (dto.points < 0 || dto.points > c.maxPoints) throw new BadRequestException(`Điểm từ 0 đến ${c.maxPoints}`);
    await this.scores.save({ month: dto.month, userId: dto.userId, criterionId: dto.criterionId, points: dto.points, note: dto.note?.trim() || null, byUserId: actor.id });
    this.pushToRouting();
    return { ok: true };
  }

  /** FR-6.8b — reply quality per sale for turns starting in [start, end). */
  async quality(start: number, end: number): Promise<Map<string, Quality>> {
    const until = Math.min(end + 6 * 3600_000, Date.now());
    const msgs = await this.messages.find({
      where: { createdAt: Between(new Date(start), new Date(until)), direction: In(['IN', 'OUT']) },
      select: { conversationId: true, direction: true, senderType: true, senderUserId: true, createdAt: true },
    });
    const convIds = [...new Set(msgs.map((m) => m.conversationId))];
    const owners = new Map<string, string | null>();
    for (let i = 0; i < convIds.length; i += 500) {
      for (const c of await this.convs.find({ where: { id: In(convIds.slice(i, i + 500)) }, select: { id: true, assigneeId: true } })) owners.set(c.id, c.assigneeId);
    }
    const wh = this.settings.get('routing.workHours');
    return replyQuality(msgs, {
      lateSeconds: this.settings.get('alerts').waitMinutes * 60, from: start, to: end,
      assigneeOf: (id) => owners.get(id) ?? null, counts: (s) => inWorkHours(wh, new Date(s)),
    });
  }

  /** Measured values per person for the month. */
  private async metrics(month: string, ids: string[]) {
    const { from, to } = monthDays(month);
    const r = dayRange(from, to);
    const range = Between(new Date(r.start), new Date(r.end - 1));
    const [perf, daily, phones, leads, quality] = await Promise.all([
      this.report.agents({ from, to }),
      this.stats.find({ where: { day: Between(from, to), userId: In(ids) } }),
      this.extractions.find({ where: { phoneAt: range, phoneAgentId: In(ids) }, select: { conversationId: true, phoneAgentId: true } }),
      this.leads.find({ where: { createdAt: range, ownerId: In(ids) }, select: { id: true, ownerId: true, phone: true, address: true, need: true } }),
      this.quality(r.start, r.end),
    ]);
    const out = new Map<string, Record<string, number | null>>();
    const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);
    const filled = (v?: string | null) => !!v?.trim();
    for (const id of ids) {
      const p = perf.agents.find((a) => a.id === id);
      const days = daily.filter((d) => d.userId === id);
      const myPhones = phones.filter((x) => x.phoneAgentId === id).length;
      const myLeads = leads.filter((x) => x.ownerId === id);
      out.set(id, {
        online_hours: Math.round(days.reduce((s, d) => s + d.onlineSeconds, 0) / 360) / 10,
        active_days: days.filter((d) => d.onlineSeconds > 0).length,
        avg_reply_seconds: p?.avgReplySeconds ?? null,
        messages: p?.messages ?? 0,
        assigned: p?.assigned ?? 0,
        resolved: p?.resolved ?? 0,
        resolve_rate: p?.resolveRate ?? null,
        phones: myPhones,
        leads: myLeads.length,
        phone_rate: pct(myPhones, p?.assigned ?? 0),
        lead_complete_rate: pct(myLeads.filter((l) => filled(l.phone) && filled(l.address) && filled(l.need)).length, myLeads.length),
        on_time_rate: onTimeRate(quality.get(id)),
        late_replies: quality.get(id)?.late ?? 0,
        ai_first: quality.get(id)?.aiFirst ?? 0,
      });
    }
    return out;
  }

  /** Bảng điểm tháng. Admins see everyone; staff see only their own row. */
  async board(month: string, me: AuthUser) {
    monthDays(month);
    const criteria = (await this.listCriteria()).filter((c) => c.active);
    const staff = (await this.users.find({ where: { isActive: true }, order: { name: 'ASC' } }))
      .filter((u) => u.role === 'AGENT' || u.autoAssign === true)
      .filter((u) => isAdmin(me) || u.id === me.id);
    const ids = staff.map((u) => u.id);
    const [values, manual] = await Promise.all([
      ids.length ? this.metrics(month, ids) : new Map(),
      ids.length ? this.scores.find({ where: { month, userId: In(ids) } }) : [],
    ]);
    const maxTotal = criteria.reduce((s, c) => s + c.maxPoints, 0);
    const rows = staff.map((u) => {
      const cells: Record<string, { value?: number | null; points: number | null; note?: string | null }> = {};
      let total = 0;
      for (const c of criteria) {
        if (c.kind === 'AUTO') {
          const value = values.get(u.id)?.[c.metric!] ?? null;
          const points = autoPoints(value, c.maxPoints, c.target!, c.floor ?? 0);
          cells[c.id] = { value, points };
          total += points;
        } else {
          const m = manual.find((x) => x.userId === u.id && x.criterionId === c.id);
          cells[c.id] = { points: m?.points ?? null, note: m?.note ?? null };
          total += m?.points ?? 0;
        }
      }
      total = Math.round(total * 10) / 10;
      const percent = maxTotal ? Math.round((total / maxTotal) * 100) : 0;
      return { userId: u.id, name: u.name, cells, total, percent, grade: grade(percent), rank: 0, missingManual: criteria.filter((c) => c.kind === 'MANUAL' && cells[c.id].points === null).length };
    }).sort((a, b) => b.total - a.total);
    rows.forEach((r, i) => { r.rank = i > 0 && r.total === rows[i - 1].total ? rows[i - 1].rank : i + 1; });
    return { month, maxTotal, criteria, metrics: RATING_METRICS, rows };
  }
}

@Controller('rating')
export class RatingController {
  constructor(private readonly svc: RatingService) {}
  @Get('board') board(@Query('month') month: string, @CurrentUser() me: AuthUser) { return this.svc.board(month, me); }
  @Get('criteria') criteria() { return this.svc.listCriteria(); }
  @Get('metrics') metrics() { return RATING_METRICS; }
  @Roles('ADMIN') @Post('criteria') create(@Body() dto: CriterionDto) { return this.svc.createCriterion(dto); }
  @Roles('ADMIN') @Patch('criteria/:id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CriterionDto) { return this.svc.updateCriterion(id, dto); }
  @Roles('ADMIN') @Delete('criteria/:id') remove(@Param('id', ParseUUIDPipe) id: string) { return this.svc.deleteCriterion(id); }
  @Roles('ADMIN') @Put('manual') manual(@Body() dto: ManualDto, @CurrentUser() me: AuthUser) { return this.svc.setManual(dto, me); }
}
