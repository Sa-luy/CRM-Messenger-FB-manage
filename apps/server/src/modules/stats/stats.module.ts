import { Controller, Get, Module } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Between, MoreThanOrEqual, Not, IsNull, Repository } from 'typeorm';
import { AgentDailyStat, AuditLog, Contact, Conversation, Lead, LeadExtraction, Message, RatingCriterion, RatingScore, User } from '../../database/entities';
import { RatingController, RatingService } from './rating';
import { ScoringModule } from '../scoring/scoring.module';
import { ReportController, ReportService } from './report';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { PresenceModule } from '../presence/presence.module';
import { PresenceService } from '../presence/presence.service';

/** spec: FR-6.4 */
@Controller('stats')
export class StatsController {
  constructor(
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly presence: PresenceService,
  ) {}

  /** spec: FR-6.13 — "lời chào và thành tích" on the home screen: the signed-in user's own numbers for today. */
  @Get('me/today')
  async myToday(@CurrentUser() me: AuthUser) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const base = () => this.messages.createQueryBuilder('m')
      .where('m.senderUserId = :id', { id: me.id }).andWhere("m.direction = 'OUT'").andWhere('m.createdAt >= :s', { s: start });
    const [sent, replied, leads] = await Promise.all([
      base().getCount(),
      base().select('COUNT(DISTINCT m.conversationId)', 'n').getRawOne<{ n: string }>(),
      this.leads.count({ where: { ownerId: me.id, createdAt: MoreThanOrEqual(start) } }),
    ]);
    return { messagesSent: sent, conversationsReplied: Number(replied?.n ?? 0), leads };
  }

  @Roles('ADMIN') @Get('overview')
  async overview() {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date();
    const [newToday, open, queued, responded, leadsToday, leadRows, agents] = await Promise.all([
      this.convs.count({ where: { createdAt: MoreThanOrEqual(start), channel: Not('TELEGRAM' as const) } }), // FR-9.5
      this.convs.count({ where: { status: 'OPEN', channel: Not('TELEGRAM' as const) } }), // FR-9.5
      this.convs.count({ where: { status: 'QUEUED' } }),
      this.convs.find({ select: { createdAt: true, firstResponseAt: true }, where: { createdAt: Between(start, end), firstResponseAt: Not(IsNull()) } }),
      this.leads.count({ where: { createdAt: MoreThanOrEqual(start) } }),
      this.leads.createQueryBuilder('l').select('l.ownerId', 'ownerId').addSelect('l.pushStatus', 'status').addSelect('COUNT(*)', 'n')
        .where('l.createdAt >= :s', { s: start }).groupBy('l.ownerId').addGroupBy('l.pushStatus').getRawMany<{ ownerId: string; status: string; n: string }>(),
      this.presence.list(),
    ]);
    const avgFirstResponseSec = responded.length
      ? Math.round(responded.reduce((s, c) => s + (new Date(c.firstResponseAt!).getTime() - new Date(c.createdAt).getTime()), 0) / responded.length / 1000)
      : null;
    return {
      newToday, open, queued, leadsToday, avgFirstResponseSec,
      agents: agents.map((a) => ({
        ...a,
        leadsToday: leadRows.filter((r) => r.ownerId === a.id).reduce((s, r) => s + Number(r.n), 0),
      })),
    };
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([Conversation, Lead, Contact, User, Message, AuditLog, LeadExtraction, AgentDailyStat, RatingCriterion, RatingScore]), PresenceModule, ScoringModule],
  controllers: [StatsController, ReportController, RatingController],
  providers: [ReportService, RatingService],
  exports: [ReportService, RatingService],
})
export class StatsModule {}
