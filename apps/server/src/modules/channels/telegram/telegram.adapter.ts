import { Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ChannelRegistry } from '../core/channel.registry';
import { ChannelAdapter, ContactProfile, InboundAttachment, InboundEvent, OutboundFile, OutboundOptions, OutboundTarget } from '../core/channel.types';
import { MediaService } from '../../media/media.service';
import { TgDriver, TgIncoming } from './tg-driver';

/** Page.externalId of a personal Telegram account: "tgu:<telegram user id>". */
export const TGU_PREFIX = 'tgu:';
const TEXT_LIMIT = 4096;

/** spec: FR-9.5 — the live Telegram sessions, by Page.externalId; also remembers what the inbox itself just sent. */
@Injectable()
export class TelegramDrivers {
  private readonly drivers = new Map<string, TgDriver>();
  private readonly sent = new Map<string, number>();

  get(pageExternalId: string) {
    const d = this.drivers.get(pageExternalId);
    if (!d) throw new ServiceUnavailableException('Tài khoản Telegram đang mất kết nối — vào Hồ sơ → Telegram của tôi để kết nối lại');
    return d;
  }
  find(pageExternalId: string) { return this.drivers.get(pageExternalId); }
  set(pageExternalId: string, d: TgDriver) { this.drivers.set(pageExternalId, d); }
  delete(pageExternalId: string) { this.drivers.delete(pageExternalId); }

  markSent(pageExternalId: string, chatId: string, msgId: number) {
    const now = Date.now();
    this.sent.set(`${pageExternalId}:${chatId}:${msgId}`, now);
    for (const [k, t] of this.sent) if (now - t > 10 * 60_000) this.sent.delete(k);
  }
  wasSent(pageExternalId: string, chatId: string, msgId: number) { return this.sent.has(`${pageExternalId}:${chatId}:${msgId}`); }
}

/** What TelegramAccountsService hands to parseWebhook: one message, its files already in our storage. */
export interface TgParsed { pageExternalId: string; pageName: string; m: TgIncoming; attachments: InboundAttachment[]; notes: string[] }

/**
 * spec: FR-9.5 — Telegram cá nhân of a sale. Each group the sale chose is one conversation (contact externalId = the
 * group's chat id); each message shows who wrote it. What the sale writes from the phone comes back as an echo.
 */
@Injectable()
export class TelegramAdapter implements ChannelAdapter, OnModuleInit {
  readonly channel = 'TELEGRAM' as const;
  constructor(private readonly drivers: TelegramDrivers, private readonly media: MediaService, private readonly registry: ChannelRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  parseWebhook(body: unknown): InboundEvent[] {
    const { pageExternalId, m, attachments, notes } = body as TgParsed;
    const text = [m.text, ...notes].filter(Boolean).join('\n');
    if (!text && !attachments.length) return []; // service messages: someone joined, title changed…
    return [{
      kind: m.out ? 'echo' : 'message', channel: this.channel, pageExternalId, contactExternalId: m.chatId,
      mid: this.mid(pageExternalId, m.chatId, m.msgId), text: text || undefined, attachments,
      senderName: m.out ? undefined : m.senderName || undefined,
      timestamp: (m.date || Date.now() / 1000) * 1000,
    }];
  }

  async sendText(to: OutboundTarget, text: string, _opts?: OutboundOptions) {
    const d = this.drivers.get(to.pageExternalId);
    let first: number | undefined;
    for (let i = 0; i < text.length; i += TEXT_LIMIT) {
      const id = await d.sendText(to.contactExternalId, text.slice(i, i + TEXT_LIMIT));
      this.drivers.markSent(to.pageExternalId, to.contactExternalId, id);
      first ??= id;
    }
    return { mid: this.mid(to.pageExternalId, to.contactExternalId, first ?? 0) };
  }

  async sendFile(to: OutboundTarget, file: OutboundFile, _opts?: OutboundOptions) {
    const id = await this.drivers.get(to.pageExternalId).sendFile(to.contactExternalId, file);
    this.drivers.markSent(to.pageExternalId, to.contactExternalId, id);
    return { mid: this.mid(to.pageExternalId, to.contactExternalId, id) };
  }

  async senderAction(to: OutboundTarget, action: 'typing_on' | 'typing_off' | 'mark_seen') {
    if (action === 'typing_on') await this.drivers.find(to.pageExternalId)?.typing(to.contactExternalId).catch(() => undefined);
  }

  async getProfile(to: OutboundTarget): Promise<ContactProfile> {
    const info = await this.drivers.get(to.pageExternalId).chatInfo(to.contactExternalId);
    // stored here: the photo comes as bytes from Telegram, not as a URL
    const avatarUrl = info.photo ? (await this.media.save(info.photo, 'image/jpeg', 'avatar.jpg')).url : undefined;
    return { name: info.title || undefined, avatarUrl };
  }

  private mid(pageExternalId: string, chatId: string, msgId: number) {
    return `${pageExternalId}:${chatId}:${msgId}`;
  }
}
