import { Controller, Get, Injectable, Logger, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { In, IsNull, LessThan, MoreThan, Not, Repository } from 'typeorm';
import { Alert, AlertKind, Contact, Conversation, User } from '../../database/entities';
import { Events } from '../../common/events';
import { AuthUser, CurrentUser, isAdmin } from '../../common/auth.decorators';
import { SettingsService } from '../settings/settings.service';
import { inWorkHours } from '../routing/strategies/tiered';
import { NotifyModule, TelegramService } from '../notify/telegram';

const QUEUE_EVERY_MS = 30 * 60_000;
const BACKLOG_EVERY_MS = 15 * 60_000;
/** Telegram allows 4096 characters per message: split on line breaks. */
export function chunks(text: string, max = 3800): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur && cur.length + line.length + 1 > max) { out.push(cur); cur = ''; }
    cur = cur ? `${cur}\n${line}` : line.slice(0, max);
  }
  if (cur) out.push(cur);
  return out;
}
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/**
 * spec: FR-4.16 — urgent alerts, checked every 30 seconds inside working hours (both routing modules):
 *  • QUEUE   — more than `queueOver` customers not handed to anyone → every admin (repeat ≤ every 30 min)
 *  • BACKLOG — a sale has more than `backlogOver` customers waiting for their reply → that sale (≤ every 15 min)
 *  • WAIT    — a customer has waited more than `waitMinutes` for the sale's reply → that sale (once per customer message)
 */
@Injectable()
export class AlertService {
  private readonly log = new Logger(AlertService.name);
  private lastQueueAlert = 0;
  private readonly lastBacklog = new Map<string, number>();
  private running = false;

  constructor(
    @InjectRepository(Alert) private readonly alerts: Repository<Alert>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly events: EventEmitter2,
  ) {}

  /** Save, push to the app, and (when switched on) to Telegram. userId null = all admins. */
  async raise(userId: string | null, kind: AlertKind, title: string, body: string, conversationId: string | null = null, telegramHtml?: string) {
    const a = await this.alerts.save(this.alerts.create({ userId, kind, title, body, conversationId }));
    this.events.emit(Events.ALERT, a);
    // FR-4.16 Telegram: wired here, switched on later with Cài đặt → Cảnh báo → "Gửi qua Telegram" once the bot is set up
    if (this.settings.get('alerts').telegram && this.telegram.status().set) {
      const to = userId ? await this.users.findBy({ id: userId }) : await this.users.findBy({ role: In(['ADMIN', 'SUPER_ADMIN']), isActive: true });
      for (const u of to) {
        if (!u.telegramEnabled || !u.telegramChatId) continue;
        for (const part of chunks(telegramHtml ?? `<b>⚠️ ${esc(title)}</b>\n${esc(body)}`)) {
          await this.telegram.send(u.telegramChatId, part).catch((e) => this.log.warn(`telegram ${u.name}: ${e.message}`));
        }
      }
    }
    return a;
  }

  /** FR-9.4 — a sale's Zalo cá nhân session dropped: tell them and the admins at once (any hour), so it gets re-scanned. */
  @OnEvent(Events.ZALO_STATUS, { async: true })
  async onZalo(e: { pageId: string; name: string; ownerUserId: string | null; connected: boolean; note: string | null }) {
    if (e.connected) return;
    const title = `Zalo "${e.name}" mất kết nối`;
    const body = `${e.note ?? 'Phiên Zalo Web đã bị ngắt'}. Tin khách nhắn Zalo sẽ không vào hộp thư cho tới khi kết nối lại (Hồ sơ → Zalo cá nhân).`;
    if (e.ownerUserId) await this.raise(e.ownerUserId, 'ZALO', title, body).catch((err) => this.log.warn(err.message));
    await this.raise(null, 'ZALO', title, body).catch((err) => this.log.warn(err.message));
  }

  @Interval(30_000)
  async check() {
    const cfg = this.settings.get('alerts');
    if (this.running || !cfg?.enabled || !inWorkHours(this.settings.get('routing.workHours'))) return;
    this.running = true;
    try {
      await this.checkQueue(cfg.queueOver);
      await this.checkBacklog(cfg.backlogOver);
      await this.checkWaiting(cfg.waitMinutes);
    } catch (e) {
      this.log.error(e?.stack ?? e);
    } finally {
      this.running = false;
    }
  }

  private async checkQueue(over: number) {
    const queued = await this.convs.count({ where: { status: 'QUEUED' } });
    if (queued <= over || Date.now() - this.lastQueueAlert < QUEUE_EVERY_MS) return;
    this.lastQueueAlert = Date.now();
    await this.raise(null, 'QUEUE', `Gấp: ${queued} khách chưa được phân`,
      `Đang có ${queued} khách chờ trong hàng đợi (ngưỡng ${over}) vì các sale đã đủ số khách chưa trả lời. ` +
      'Nhắc sale trả lời bớt khách đang chờ để hệ thống chia tiếp.');
  }

  private async checkBacklog(over: number) {
    const rows = await this.convs.createQueryBuilder('c')
      .select('c.assigneeId', 'uid').addSelect('COUNT(*)', 'n')
      .where('c.status = :s', { s: 'OPEN' }).andWhere('c.salePending = :p', { p: true }).andWhere('c.assigneeId IS NOT NULL')
      .groupBy('c.assigneeId').getRawMany<{ uid: string; n: string }>();
    for (const r of rows) {
      const n = Number(r.n);
      if (n <= over || Date.now() - (this.lastBacklog.get(r.uid) ?? 0) < BACKLOG_EVERY_MS) continue;
      this.lastBacklog.set(r.uid, Date.now());
      await this.raise(r.uid, 'BACKLOG', `Gấp: bạn có ${n} khách chưa trả lời`,
        `Bạn đang có ${n} khách chờ trả lời (ngưỡng ${over}). Hãy trả lời ngay — khách chờ lâu sẽ do AI của Meta trả lời và bị tính vào điểm.`);
    }
  }

  private async checkWaiting(minutes: number) {
    const cutoff = new Date(Date.now() - minutes * 60_000);
    const late = await this.convs.find({
      where: { status: 'OPEN', salePending: true, assigneeId: Not(IsNull()), lastCustomerMessageAt: LessThan(cutoff) },
      select: { id: true, assigneeId: true, contactId: true, lastCustomerMessageAt: true }, take: 500,
    });
    if (!late.length) return;
    // one alert per customer message: skip conversations already alerted since that message arrived
    const done = await this.alerts.find({
      where: { kind: 'WAIT', conversationId: In(late.map((c) => c.id)), createdAt: MoreThan(new Date(Date.now() - 2 * 86400_000)) },
      select: { conversationId: true, createdAt: true },
    });
    const names = new Map((await this.contacts.find({ where: { id: In(late.map((c) => c.contactId)) }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    for (const c of late) {
      const since = new Date(c.lastCustomerMessageAt!).getTime();
      if (done.some((d) => d.conversationId === c.id && new Date(d.createdAt).getTime() >= since)) continue;
      const waited = Math.round((Date.now() - since) / 60_000);
      await this.raise(c.assigneeId!, 'WAIT', `Gấp: khách chờ ${waited} phút`,
        `${names.get(c.contactId) ?? 'Khách'} đã chờ ${waited} phút chưa được bạn trả lời (quá ${minutes} phút). Bị tính là trả lời trễ.`, c.id);
    }
  }

  list(me: AuthUser) {
    return this.alerts.find({
      where: isAdmin(me) ? [{ userId: me.id }, { userId: IsNull() }] : { userId: me.id },
      order: { createdAt: 'DESC' }, take: 50,
    });
  }

  async read(me: AuthUser, id?: string) {
    const mine = isAdmin(me) ? [me.id, null] : [me.id];
    for (const u of mine) {
      await this.alerts.update({ ...(id ? { id } : {}), userId: u === null ? IsNull() : u, readAt: IsNull() }, { readAt: new Date() });
    }
    return { ok: true };
  }
}

@Controller('alerts')
export class AlertsController {
  constructor(private readonly svc: AlertService) {}
  @Get() list(@CurrentUser() me: AuthUser) { return this.svc.list(me); }
  @Post('read') readAll(@CurrentUser() me: AuthUser) { return this.svc.read(me); }
  @Post(':id/read') read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) { return this.svc.read(me, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Alert, Conversation, Contact, User]), NotifyModule],
  controllers: [AlertsController],
  providers: [AlertService],
  exports: [AlertService],
})
export class AlertsModule {}
