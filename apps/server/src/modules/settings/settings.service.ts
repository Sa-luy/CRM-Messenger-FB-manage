import { BadRequestException, Body, Controller, Get, Global, Injectable, Module, OnModuleInit, Put } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Setting } from '../../database/entities';
import { Roles } from '../../common/auth.decorators';
import { FacebookCredentialsController, FacebookCredentialsService } from './fb-credentials';
import { DEFAULT_NEGATIVE_KEYWORDS, normalKeywords } from '../../common/negative';

export interface AlertSettings { enabled: boolean; queueOver: number; backlogOver: number; waitMinutes: number; telegram: boolean }
export interface WorkHours { enabled: boolean; start: string; end: string; days: number[]; breaks?: { start: string; end: string }[] }

/** spec: FR-6.3 — runtime settings editable by admins. */
export const DEFAULT_SETTINGS = {
  /**
   * tiered = module 1 "Theo vòng + tỉ lệ điểm" (FR-4.12/4.14); spread = module 2 "Rải đều" (FR-4.15);
   * the other three are the original simple strategies.
   */
  'routing.strategy': 'least_load' as 'least_load' | 'round_robin' | 'score' | 'tiered' | 'spread',
  /** FR-4.15 — module "Rải đều": most conversations waiting for one sale's reply. */
  'routing.spreadCap': 20,
  /** FR-4.16 — urgent alerts (both modules). telegram: also send via the Telegram bot (to switch on later). */
  'alerts': { enabled: true, queueOver: 50, backlogOver: 10, waitMinutes: 5, telegram: false } as AlertSettings,
  /** FR-6.10 — daily fairness report; at = 'HH:MM' VN time, '' = 5 minutes after working hours end (else 23:00). */
  'report.daily': { enabled: true, at: '' } as { enabled: boolean; at: string },
  /** FR-1.8 — Facebook comments: auto private reply (Messenger), public reply, auto-hide. {name} = commenter's name. */
  'comments': {
    enabled: true,
    privateReply: true,
    privateText: 'Dạ chào {name}, shop đã nhận được bình luận của anh/chị ạ. Anh/chị cho shop xin số điện thoại và khu vực để shop tư vấn và báo giá chi tiết nhé ❤️',
    publicReply: true,
    publicText: 'Dạ shop đã inbox {name} rồi ạ, anh/chị kiểm tra tin nhắn giúp shop nhé ❤️',
    hidePhone: true,
    hideNegative: true,
    maxAgeMinutes: 60,
  } as CommentSettings,
  /** FR-4.12 — rounds of "conversations waiting for this sale's reply": 5 → 10 → 15 → 20, then stop (Meta AI takes over). */
  'routing.tiers': [5, 10, 15, 20] as number[],
  /** FR-4.14 — batch size for the fair share by rating (0 = off). */
  'routing.fairWindow': 50,
  /** FR-4.13 — auto-assign only inside working hours (VN time); outside, conversations wait in the queue. */
  'routing.workHours': { enabled: true, start: '08:00', end: '22:00', days: [0, 1, 2, 3, 4, 5, 6], breaks: [{ start: '12:00', end: '13:00' }] } as WorkHours,
  'routing.agentCanSeeQueue': true,
  'routing.autoAssign': true,
  'messenger.humanAgentTag': false,
  'leads.autoCreate': true,
  /** FR-2.17 — customer is upset: warn the sale above the chat box. */
  'chat.negativeKeywords': DEFAULT_NEGATIVE_KEYWORDS as string[],
  'leads.needKeywords': [
    'pin luu tru', 'pin lithium', 'luu tru', 'inverter', 'bien tan', 'dien mat troi', 'nang luong mat troi',
    'tam pin', 'solar', 'hoa luoi', 'bam tai', 'hybrid', 'kwh', 'lap dat', 'lap', 'bao gia', 'gia',
    'tu van', 'combo', 'mua', 'dat hang', 'tien dien', 'tiet kiem dien', 'gs power', 'pin', 'ac quy', 'may phat dien',
  ] as string[],
};
export interface CommentSettings {
  enabled: boolean; privateReply: boolean; privateText: string; publicReply: boolean; publicText: string;
  hidePhone: boolean; hideNegative: boolean;
  /** auto actions only for comments younger than this (late webhooks / sync must not message old commenters) */
  maxAgeMinutes: number;
}
export type SettingsShape = typeof DEFAULT_SETTINGS;
export type SettingKey = keyof SettingsShape;

@Injectable()
export class SettingsService implements OnModuleInit {
  private cache = { ...DEFAULT_SETTINGS } as SettingsShape;
  constructor(@InjectRepository(Setting) private readonly repo: Repository<Setting>) {}

  async onModuleInit() {
    for (const row of await this.repo.find()) {
      if (row.key in DEFAULT_SETTINGS) (this.cache as Record<string, unknown>)[row.key] = row.value;
    }
    // saved before breaks existed → the default lunch break (12:00–13:00) applies until the admin changes it
    const wh = this.cache['routing.workHours'];
    if (wh && !Array.isArray(wh.breaks)) this.cache['routing.workHours'] = { ...wh, breaks: DEFAULT_SETTINGS['routing.workHours'].breaks };
    for (const k of ['alerts', 'report.daily', 'comments'] as const) this.cache[k] = { ...DEFAULT_SETTINGS[k], ...(this.cache[k] as object) } as never;
  }

  get<K extends SettingKey>(key: K): SettingsShape[K] {
    return this.cache[key];
  }

  all() {
    return { ...this.cache };
  }

  async update(patch: Partial<SettingsShape>) {
    patch = { ...patch };
    if (patch['routing.strategy'] !== undefined && !['least_load', 'round_robin', 'score', 'tiered', 'spread'].includes(patch['routing.strategy'])) {
      throw new BadRequestException('Cách chia không hợp lệ');
    }
    if (patch['routing.tiers'] !== undefined) {
      const t = [...new Set((patch['routing.tiers'] ?? []).map(Number))].filter((n) => Number.isInteger(n) && n > 0 && n <= 500).sort((a, b) => a - b);
      if (!t.length || t.length > 10) throw new BadRequestException('Các vòng phải là số nguyên dương, ví dụ 5, 10, 15, 20');
      patch['routing.tiers'] = t;
    }
    if (patch['routing.fairWindow'] !== undefined) {
      const n = Number(patch['routing.fairWindow']);
      if (!Number.isInteger(n) || n < 0 || n > 1000) throw new BadRequestException('Số khách mỗi đợt phải từ 0 đến 1000');
      patch['routing.fairWindow'] = n;
    }
    if (patch['chat.negativeKeywords'] !== undefined) {
      const k = normalKeywords(Array.isArray(patch['chat.negativeKeywords']) ? patch['chat.negativeKeywords'] : []);
      if (k.length > 500) throw new BadRequestException('Tối đa 500 từ khoá');
      patch['chat.negativeKeywords'] = k;
    }
    if (patch['routing.spreadCap'] !== undefined) {
      const n = Number(patch['routing.spreadCap']);
      if (!Number.isInteger(n) || n < 1 || n > 500) throw new BadRequestException('Số tin tối đa mỗi sale phải từ 1 đến 500');
      patch['routing.spreadCap'] = n;
    }
    if (patch['alerts'] !== undefined) {
      const a = { ...this.cache['alerts'], ...patch['alerts'] };
      for (const k of ['queueOver', 'backlogOver', 'waitMinutes'] as const) {
        a[k] = Number(a[k]);
        if (!Number.isInteger(a[k]) || a[k] < 1 || a[k] > 10000) throw new BadRequestException('Ngưỡng cảnh báo phải là số nguyên dương');
      }
      patch['alerts'] = { ...a, enabled: !!a.enabled, telegram: !!a.telegram };
    }
    if (patch['report.daily'] !== undefined) {
      const r = { ...this.cache['report.daily'], ...patch['report.daily'] };
      if (r.at && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(r.at)) throw new BadRequestException('Giờ gửi báo cáo dạng HH:MM, hoặc để trống');
      patch['report.daily'] = { enabled: !!r.enabled, at: r.at ? r.at.padStart(5, '0') : '' };
    }
    if (patch['comments'] !== undefined) {
      const c = { ...this.cache['comments'], ...patch['comments'] };
      const text = (t: unknown, what: string) => {
        const v = String(t ?? '').trim();
        if (v.length > 1000) throw new BadRequestException(`${what}: tối đa 1000 ký tự`);
        return v;
      };
      c.privateText = text(c.privateText, 'Tin nhắn riêng');
      c.publicText = text(c.publicText, 'Trả lời công khai');
      if (c.privateReply && !c.privateText) throw new BadRequestException('Nhập nội dung tin nhắn riêng hoặc tắt tự nhắn riêng');
      if (c.publicReply && !c.publicText) throw new BadRequestException('Nhập nội dung trả lời công khai hoặc tắt tự trả lời');
      const age = Number(c.maxAgeMinutes);
      if (!Number.isInteger(age) || age < 1 || age > 10080) throw new BadRequestException('Thời gian tối đa từ 1 đến 10080 phút (7 ngày)');
      patch['comments'] = {
        enabled: !!c.enabled, privateReply: !!c.privateReply, privateText: c.privateText, publicReply: !!c.publicReply, publicText: c.publicText,
        hidePhone: !!c.hidePhone, hideNegative: !!c.hideNegative, maxAgeMinutes: age,
      };
    }
    if (patch['routing.workHours'] !== undefined) {
      const w = { ...this.cache['routing.workHours'], ...patch['routing.workHours'] };
      const hhmm = /^([01]?\d|2[0-3]):[0-5]\d$/;
      if (!hhmm.test(w.start) || !hhmm.test(w.end)) throw new BadRequestException('Giờ phải theo dạng HH:MM, ví dụ 08:00');
      const days = [...new Set((w.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (w.enabled && !days.length) throw new BadRequestException('Chọn ít nhất một ngày làm việc');
      const breaks = (w.breaks ?? []).filter((b) => b && (b.start || b.end)).map((b) => {
        if (!hhmm.test(b.start) || !hhmm.test(b.end) || b.start === b.end) throw new BadRequestException('Giờ nghỉ phải theo dạng HH:MM, giờ bắt đầu khác giờ kết thúc');
        return { start: b.start.padStart(5, '0'), end: b.end.padStart(5, '0') };
      });
      if (breaks.length > 5) throw new BadRequestException('Tối đa 5 khoảng nghỉ');
      patch['routing.workHours'] = { enabled: !!w.enabled, start: w.start.padStart(5, '0'), end: w.end.padStart(5, '0'), days, breaks };
    }
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULT_SETTINGS)) continue;
      await this.repo.save({ key, value });
      (this.cache as Record<string, unknown>)[key] = value;
    }
    return this.all();
  }
}

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}
  @Get() get() { return this.settings.all(); }
  @Roles('ADMIN') @Put() put(@Body() body: Partial<SettingsShape>) { return this.settings.update(body); }
}

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Setting])],
  controllers: [FacebookCredentialsController, SettingsController],
  providers: [SettingsService, FacebookCredentialsService],
  exports: [SettingsService, FacebookCredentialsService],
})
export class SettingsModule {}
