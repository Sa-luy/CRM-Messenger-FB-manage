import { BadRequestException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { Conversation, Message } from '../../database/entities';
import { AuthUser } from '../../common/auth.decorators';
import { Events } from '../../common/events';
import { preview } from '../../common/text.util';
import { ChannelRegistry } from '../channels/core/channel.registry';
import { OutboundOptions, OutboundTarget } from '../channels/core/channel.types';
import { PagesService } from '../pages/pages.service';
import { MediaService, MAX_UPLOAD_BYTES } from '../media/media.service';
import { SettingsService } from '../settings/settings.service';
import { RoutingService } from '../routing/routing.service';
import { ConversationsService } from './conversations.service';
import { CommentsService } from './comments.service';

export interface UploadedFile { buffer: Buffer; mimetype: string; originalname: string; size: number }

const HOUR = 3600_000;

/** Agent → customer. spec: FR-2.6, FR-2.14, design §4.4 */
@Injectable()
export class OutboundService {
  private readonly log = new Logger(OutboundService.name);
  private readonly typingAt = new Map<string, number>();

  constructor(
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly conversations: ConversationsService,
    private readonly pages: PagesService,
    private readonly media: MediaService,
    private readonly registry: ChannelRegistry,
    private readonly settings: SettingsService,
    private readonly routing: RoutingService,
    private readonly events: EventEmitter2,
    private readonly comments: CommentsService,
  ) {}

  /** FR-2.14 — Messenger 24h standard window, then HUMAN_AGENT tag up to 7 days. */
  windowOptions(c: Conversation): OutboundOptions {
    if (c.channel === 'ZALO') return {}; // FR-9.4 — a personal Zalo chat has no reply window
    if (c.channel === 'TELEGRAM') return {}; // FR-9.5 — a personal Telegram account has no reply window
    if (c.channel === 'TIKTOK') return {}; // FR-9.3 — TikTok's own messaging window is checked by TikTok (API pending)
    const last = c.lastCustomerMessageAt ? new Date(c.lastCustomerMessageAt).getTime() : 0;
    const age = Date.now() - last;
    if (age <= 24 * HOUR) return {};
    if (age <= 7 * 24 * HOUR && this.settings.get('messenger.humanAgentTag')) return { tag: 'HUMAN_AGENT' };
    throw new UnprocessableEntityException(
      age <= 7 * 24 * HOUR
        ? 'Đã quá 24 giờ kể từ tin nhắn cuối của khách. Bật thẻ HUMAN_AGENT trong Cài đặt (cần Meta duyệt) để trả lời trong 7 ngày.'
        : 'Đã quá 7 ngày kể từ tin nhắn cuối của khách — Messenger không cho phép gửi tin.',
    );
  }

  private async target(c: Conversation): Promise<OutboundTarget> {
    return { pageExternalId: c.page.externalId, pageToken: await this.pages.token(c.pageId), contactExternalId: c.contact.externalId };
  }

  async send(conversationId: string, actor: AuthUser, text: string | undefined, files: UploadedFile[]) {
    text = text?.trim();
    if (!text && !files.length) throw new BadRequestException('Tin nhắn trống');
    for (const f of files) {
      if (f.size > MAX_UPLOAD_BYTES) throw new BadRequestException(`${f.originalname} vượt quá 25MB`);
      if (!this.media.isAllowed(f.mimetype)) throw new BadRequestException(`Định dạng ${f.mimetype} không được hỗ trợ`);
    }
    let conv = await this.conversations.getForWrite(conversationId, actor);
    if (conv.type === 'COMMENT') { // FR-1.8 — a comment thread is answered publicly under the latest comment
      if (files.length) throw new BadRequestException('Trả lời bình luận chỉ gửi được chữ');
      return this.comments.replyByUser(conv, text!, actor);
    }
    const opts = this.windowOptions(conv);
    if (!conv.assigneeId) {
      // an admin replying from the queue takes it; a sale cannot (FR-4.6), claim() refuses
      await this.routing.claim(conv.id, actor);
      conv = await this.conversations.load(conv.id);
    }

    // Persist first (optimistic UI), then deliver.
    const pending: Message[] = [];
    for (const f of files) {
      const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
      const att = await this.media.save(f.buffer, f.mimetype, name);
      pending.push(await this.messages.save(this.messages.create({
        conversationId, direction: 'OUT', senderType: 'AGENT', senderUserId: actor.id, senderName: actor.name,
        attachments: [att], status: 'PENDING',
      })));
    }
    if (text) {
      pending.push(await this.messages.save(this.messages.create({
        conversationId, direction: 'OUT', senderType: 'AGENT', senderUserId: actor.id, senderName: actor.name, text, status: 'PENDING',
      })));
    }
    pending.forEach((m) => this.events.emit(Events.MESSAGE_CREATED, { conversationId, messageId: m.id }));

    const now = new Date();
    const last = pending[pending.length - 1];
    await this.convs.update({ id: conversationId }, {
      lastMessageAt: now, lastMessagePreview: preview(last.text, last.attachments ?? undefined), lastMessageFromPage: true,
      awaitingReply: false, salePending: false, unreadCount: 0, ...(conv.firstResponseAt ? {} : { firstResponseAt: now }),
      ...(conv.status === 'DONE' ? { status: 'OPEN' as const } : {}),
    });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId });
    if (conv.salePending) this.events.emit(Events.SALE_REPLIED, { conversationId, userId: actor.id }); // FR-4.12: a slot is free again

    const target = await this.target(conv);
    // replying = the page has read the customer's messages (clears "chưa đọc" on Meta's side too)
    await this.registry.get(conv.channel).senderAction(target, 'mark_seen')
      .catch((e) => this.log.warn(`mark_seen failed ${conversationId}: ${e.message}`));
    for (const m of pending) await this.deliver(conv, m, target, opts);
    return this.messages.findByIds(pending.map((m) => m.id));
  }

  private async deliver(conv: Conversation, m: Message, target: OutboundTarget, opts: OutboundOptions) {
    const adapter = this.registry.get(conv.channel);
    try {
      const res = m.attachments?.length
        ? await adapter.sendFile(target, {
            buffer: await this.media.read(m.attachments[0].url), mime: m.attachments[0].mime ?? 'application/octet-stream',
            name: m.attachments[0].name ?? 'file', type: m.attachments[0].type,
          }, { ...opts, metadata: m.id })
        : await adapter.sendText(target, m.text ?? '', { ...opts, metadata: m.id });
      await this.messages.update({ id: m.id }, { status: 'SENT', externalId: res.mid, error: null });
    } catch (e) {
      this.log.warn(`send failed ${m.id}: ${e.message}`);
      await this.messages.update({ id: m.id }, { status: 'FAILED', error: String(e.message).slice(0, 500) });
    }
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: m.id });
  }

  async retry(conversationId: string, messageId: string, actor: AuthUser) {
    const conv = await this.conversations.getForWrite(conversationId, actor);
    const m = await this.messages.findOneBy({ id: messageId, conversationId });
    if (!m) throw new NotFoundException();
    if (m.status !== 'FAILED') throw new BadRequestException('Tin nhắn không ở trạng thái lỗi');
    await this.deliver(conv, m, await this.target(conv), this.windowOptions(conv));
    return this.messages.findOneBy({ id: messageId });
  }

  async markSeen(conversationId: string) {
    const conv = await this.conversations.load(conversationId);
    if (conv.type === 'COMMENT') return;
    await this.registry.get(conv.channel).senderAction(await this.target(conv), 'mark_seen')
      .catch((e) => this.log.warn(`mark_seen failed ${conversationId}: ${e.message}`));
  }

  /** FR-2.15 — forward agent typing to Messenger, throttled to once per 5s per conversation. */
  @OnEvent(Events.AGENT_TYPING, { async: true })
  async onTyping({ conversationId }: { conversationId: string }) {
    const now = Date.now();
    if (now - (this.typingAt.get(conversationId) ?? 0) < 5000) return;
    this.typingAt.set(conversationId, now);
    try {
      const conv = await this.conversations.load(conversationId);
      if (conv.type === 'COMMENT') return;
      await this.registry.get(conv.channel).senderAction(await this.target(conv), 'typing_on');
    } catch { /* best effort */ }
  }
}
