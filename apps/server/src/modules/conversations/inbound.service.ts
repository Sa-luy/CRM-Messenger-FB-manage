import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, LessThanOrEqual, Repository } from 'typeorm';
import { Contact, Conversation, Message, Page } from '../../database/entities';
import { DEFAULT_CONTACT_NAME } from '../../database/entities/contact.entity';
import { Events } from '../../common/events';
import { preview } from '../../common/text.util';
import { ChannelRegistry } from '../channels/core/channel.registry';
import { AdReferral, InboundAttachment, InboundEvent, OWNED_CHANNELS } from '../channels/core/channel.types';
import { PagesService } from '../pages/pages.service';
import { MediaService } from '../media/media.service';
import { SYSTEM_LABELS } from '../labels/labels.module';
import { ConversationsService } from './conversations.service';
import { addSystemMessage } from '../../database/system-message';
import { SettingsService } from '../settings/settings.service';
import { findNegative } from '../../common/negative';
import { GraphClient } from '../channels/facebook/graph.client';

const sentAt = (e: { synced?: boolean; timestamp: number }) => (e.synced && e.timestamp ? new Date(e.timestamp) : new Date());
/** A late (synced) message older than what the conversation already shows must not overwrite its preview. */
const isLatest = (c: Conversation, at: Date) => !c.lastMessageAt || at.getTime() >= new Date(c.lastMessageAt).getTime() - 1000;
/** Meta's own inbox app; anything else that replies as the page is an automation (Meta AI, chatbot tools…). */
const META_INBOX_APPS = new Set(['263902037430900', '1517832211847102']);
const echoSource = (appId?: string) => (!appId || META_INBOX_APPS.has(appId) ? 'Meta' : 'Meta AI / tự động');

/** Normalised channel events → contacts, conversations, messages. spec: FR-1.6, FR-2.7, FR-2.9, design §4.1 */
@Injectable()
export class InboundService {
  private readonly log = new Logger(InboundService.name);
  /** contacts whose missing name was already looked up again since the server started */
  private readonly nameRetried = new Set<string>();
  /** per-customer chain of events being handled (see handle) */
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly pages: PagesService,
    private readonly media: MediaService,
    private readonly registry: ChannelRegistry,
    private readonly conversations: ConversationsService,
    private readonly events: EventEmitter2,
    private readonly graph: GraphClient,
    private readonly settings: SettingsService,
  ) {}

  /** Sequential to keep per-page message order. */
  async handleMany(events: InboundEvent[]) {
    for (const e of events) {
      try {
        await this.handle(e);
      } catch (err) {
        this.log.error(`failed ${e.kind}: ${err?.stack ?? err}`);
      }
    }
  }

  /**
   * One customer's events are handled one at a time, across webhook calls and the sync: Meta often sends the ad
   * referral and the first message in two requests at the same moment, which used to create the contact twice.
   */
  handle(e: InboundEvent) {
    const key = `${e.pageExternalId}:${e.contactExternalId}`;
    const run = (this.queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => this.handleOne(e));
    this.queues.set(key, run);
    const done = () => { if (this.queues.get(key) === run) this.queues.delete(key); };
    run.then(done, done);
    return run;
  }

  private async handleOne(e: InboundEvent) {
    const page = await this.pages.findByExternalId(e.pageExternalId);
    if (!page) return this.log.warn(`Event for unknown page ${e.pageExternalId}`);

    switch (e.kind) {
      case 'message': return this.onMessage(page, e);
      case 'echo': return this.onEcho(page, e);
      case 'read':
      case 'delivery': return this.onStatus(page, e);
      case 'postback':
      case 'referral': return this.onReferral(page, e);
    }
  }

  private async onMessage(page: Page, e: Extract<InboundEvent, { kind: 'message' | 'echo' }>) {
    if (await this.messages.existsBy({ externalId: e.mid })) return; // FR-1.6
    const { contact, conv, isNew } = await this.getOrCreate(page, e.contactExternalId, { at: sentAt(e) });
    // the ad note goes before the customer's first message from that ad (and the ad must be known before routing)
    if (e.referral) await this.applyReferral(page, conv, e.referral);
    const attachments = await Promise.all(e.attachments.map((a) => this.ingest(a)));
    const at = sentAt(e);
    const msg = await this.messages.save(this.messages.create({
      conversationId: conv.id, externalId: e.mid, direction: 'IN', senderType: 'CUSTOMER', senderName: e.senderName ?? contact.name, // FR-9.5 group member
      text: e.text ?? null, attachments: attachments.length ? attachments : null, status: 'RECEIVED',
      ...(e.synced ? { createdAt: at } : {}),
    }));
    await this.convs.update({ id: conv.id }, {
      ...(isLatest(conv, at) ? {
        lastMessageAt: at, lastCustomerMessageAt: at, lastMessagePreview: preview(e.text, attachments),
        // FR-9.5 — Telegram group chatter is nobody waiting for a sale: no wait alerts, no requeue
        lastMessageFromPage: false, awaitingReply: page.channel !== 'TELEGRAM', salePending: page.channel !== 'TELEGRAM',
      } : {}),
      unreadCount: conv.unreadCount + 1,
      ...this.negative(e.text, at, conv),
    });
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: msg.id });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
    await this.events.emitAsync(Events.MESSAGE_RECEIVED, { conversationId: conv.id, messageId: msg.id, isNewConversation: isNew });
  }

  /** Remote file → our storage; a file the channel already stored (FR-9.5 Telegram) is kept as is. */
  private ingest(a: InboundAttachment) {
    if (a.url.startsWith('/api/media/')) return Promise.resolve({ type: a.type, url: a.url, name: a.name, mime: a.mime, size: a.size });
    return this.media.ingestRemote(a.url, a.type, a.name);
  }

  /** Message sent by the page from elsewhere (Meta inbox, phone) or our own echo. */
  private async onEcho(page: Page, e: Extract<InboundEvent, { kind: 'message' | 'echo' }>) {
    if (e.metadata) {
      const own = await this.messages.findOneBy({ id: e.metadata });
      if (own) {
        if (!own.externalId) await this.messages.update({ id: own.id }, { externalId: e.mid });
        return;
      }
    }
    if (await this.messages.existsBy({ externalId: e.mid })) return;
    const at = sentAt(e);
    // only the page wrote (greeting, Meta AI, Business Suite): nobody is waiting — no queue, no routing until the customer writes
    const { conv } = await this.getOrCreate(page, e.contactExternalId, { at, fromPage: true });
    const attachments = await Promise.all(e.attachments.map((a) => this.ingest(a)));
    if (e.appId) this.log.log(`echo from app ${e.appId} on ${page.name}`);
    const msg = await this.messages.save(this.messages.create({
      conversationId: conv.id, externalId: e.mid, direction: 'OUT', senderType: 'AGENT',
      senderName: OWNED_CHANNELS.includes(page.channel) ? `${page.name.split(' · ')[0]} (điện thoại)` : `${page.name} (${echoSource(e.appId)})`, // FR-9.4, FR-9.5
      text: e.text ?? null, attachments: attachments.length ? attachments : null, status: 'SENT',
      ...(e.synced ? { createdAt: at } : {}),
    }));
    // A reply from Meta (Business Suite / Meta AI) answers the customer but is not a sale's reply: salePending stays.
    if (isLatest(conv, at)) {
      await this.convs.update({ id: conv.id }, {
        lastMessageAt: at, lastMessagePreview: preview(e.text, attachments), lastMessageFromPage: true, awaitingReply: false,
      });
    }
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: msg.id });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
  }

  private async onStatus(page: Page, e: Extract<InboundEvent, { kind: 'read' | 'delivery' }>) {
    const contact = await this.contacts.findOneBy({ pageId: page.id, externalId: e.contactExternalId });
    if (!contact) return;
    const conv = await this.convs.findOne({ where: { contactId: contact.id, type: 'DM' }, order: { createdAt: 'DESC' } });
    if (!conv) return;
    const from = e.kind === 'read' ? ['SENT', 'DELIVERED'] : ['SENT'];
    const status = e.kind === 'read' ? 'READ' : 'DELIVERED';
    const rows = await this.messages.find({
      select: { id: true },
      where: { conversationId: conv.id, direction: 'OUT', status: In(from), createdAt: LessThanOrEqual(new Date(e.watermark)) },
    });
    if (!rows.length) return;
    await this.messages.update({ id: In(rows.map((r) => r.id)) }, { status });
    this.events.emit(Events.MESSAGE_STATUS, { conversationId: conv.id, messageIds: rows.map((r) => r.id), status });
  }

  private async onReferral(page: Page, e: Extract<InboundEvent, { kind: 'postback' | 'referral' }>) {
    const { conv, contact, isNew } = await this.getOrCreate(page, e.contactExternalId);
    if (e.referral) await this.applyReferral(page, conv, e.referral);
    if (e.kind === 'postback' && e.text) {
      const mid = `postback:${e.contactExternalId}:${e.timestamp}`;
      if (await this.messages.existsBy({ externalId: mid })) return;
      const msg = await this.messages.save(this.messages.create({
        conversationId: conv.id, externalId: mid, direction: 'IN', senderType: 'CUSTOMER', senderName: contact.name, text: e.text, status: 'RECEIVED',
      }));
      const now = new Date();
      await this.convs.update({ id: conv.id }, {
        lastMessageAt: now, lastCustomerMessageAt: now, lastMessagePreview: preview(e.text), lastMessageFromPage: false,
        awaitingReply: true, salePending: true, unreadCount: conv.unreadCount + 1, ...this.negative(e.text, now, conv),
      });
      this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: msg.id });
      await this.events.emitAsync(Events.MESSAGE_RECEIVED, { conversationId: conv.id, messageId: msg.id, isNewConversation: isNew });
    }
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
  }

  /** FR-2.17 — negative words in a customer message → fields that raise the warning above the chat box. */
  private negative(text: string | undefined, at: Date, conv: Conversation) {
    const hits = findNegative(text, this.settings.get('chat.negativeKeywords'));
    if (!hits.length) return {};
    // keep adding words until the sale marks the warning seen, so nothing said earlier is lost
    const unseen = conv.negativeAt && (!conv.negativeSeenAt || new Date(conv.negativeSeenAt) < new Date(conv.negativeAt));
    const words = [...new Set([...(unseen && conv.negativeWords ? conv.negativeWords.split(', ') : []), ...hits])].slice(-10);
    return { negativeAt: at, negativeWords: words.join(', '), negativeText: (text ?? '').slice(0, 300), negativeSeenAt: null };
  }

  /**
   * FR-2.9 — the customer wrote from an ad: remember which one (title, picture, post) on the conversation and
   * note it in the chat, so the sale sees exactly which ad each customer came from (also when they come back
   * through another ad later).
   */
  private async applyReferral(page: Page, conv: Conversation, r: AdReferral) {
    if (r.source !== 'ADS' && !r.adId) return;
    this.log.log(`ad referral on ${page.name}: ad ${r.adId ?? '?'} "${r.adTitle ?? ''}"`);
    let title = r.adTitle ?? null;
    if (!title && r.adId) {
      // needs ads_read on the page token — fine if it fails, the ad id is still shown
      title = await this.pages.token(page.id)
        .then((t) => this.graph.request<{ name?: string }>('GET', `${r.adId}?fields=name`, t))
        .then((a) => a.name ?? null).catch(() => null);
    }
    const sameAd = conv.adId && conv.adId === (r.adId ?? null);
    let image = sameAd ? conv.adImage : null;
    if (r.adImage && !image) image = await this.media.ingestRemote(r.adImage, 'image', 'quang-cao.jpg').then((m) => m.url).catch(() => r.adImage ?? null);
    await this.convs.update({ id: conv.id }, {
      adId: r.adId ?? conv.adId ?? null, adTitle: title ?? (sameAd ? conv.adTitle : null), adImage: image,
      adPostId: r.postId ?? (sameAd ? conv.adPostId : null), adAt: new Date(),
    });
    await this.conversations.addLabelByName(conv.id, SYSTEM_LABELS.AD_REPLY);
    if (!sameAd) await addSystemMessage(this.messages, this.events, conv.id, `📣 Khách nhắn từ quảng cáo: ${title ?? 'không rõ tên'}${r.adId ? ` (ad_id ${r.adId})` : ''}`);
  }

  /**
   * FR-1.8 — a private reply to a comment opened (or reached) the customer's Messenger thread: keep the comment and
   * the post (ad or not) on that conversation, note it in the chat, and store our message unless its echo came first.
   */
  async linkFromComment(page: Page, psid: string, o: {
    commentConv: Conversation; commentId: string; commentText: string | null; replyText: string; mid?: string;
    senderName: string; senderUserId?: string | null;
  }): Promise<string> {
    const { conv } = await this.getOrCreate(page, psid);
    const c = o.commentConv;
    await this.convs.update({ id: conv.id }, {
      originCommentId: o.commentId, originComment: (o.commentText ?? '').slice(0, 1000) || null, originAt: new Date(),
      postId: c.postId, postText: c.postText, postImage: c.postImage, postUrl: c.postUrl, postIsAd: c.postIsAd,
      linkedConversationId: c.id,
    });
    if (c.postIsAd) await this.conversations.addLabelByName(conv.id, SYSTEM_LABELS.AD_REPLY);
    const what = c.postIsAd ? 'bài quảng cáo' : 'bài viết';
    const post = c.postText ? ` «${preview(c.postText).slice(0, 80)}»` : '';
    await addSystemMessage(this.messages, this.events, conv.id, `💬 Khách bình luận ${what}${post}: "${(o.commentText ?? '').slice(0, 300) || '[ảnh / nhãn dán]'}"`);
    if (o.mid) {
      const echo = await this.messages.findOneBy({ externalId: o.mid });
      if (echo) await this.messages.update({ id: echo.id }, { senderName: o.senderName, senderUserId: o.senderUserId ?? null, senderType: o.senderUserId ? 'AGENT' : 'BOT' });
      else {
        const m = await this.messages.save(this.messages.create({
          conversationId: conv.id, externalId: o.mid, direction: 'OUT', senderType: o.senderUserId ? 'AGENT' : 'BOT',
          senderUserId: o.senderUserId ?? null, senderName: o.senderName, text: o.replyText, status: 'SENT',
        })).catch(() => null); // the echo may land in between — it is the same message
        if (m) this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: m.id });
      }
      const now = new Date();
      await this.convs.update({ id: conv.id }, { lastMessageAt: now, lastMessagePreview: preview(o.replyText), lastMessageFromPage: true });
    }
    // FR-1.8 — the commenter is now a Messenger chat: it goes to the sale holding the comment (no second routing),
    // else to the queue and the next sale; a chat already with a sale stays theirs
    const cur = await this.convs.findOneByOrFail({ id: conv.id });
    if (cur.status !== 'SPAM') {
      if (cur.assigneeId) {
        if (cur.status !== 'OPEN') await this.convs.update({ id: conv.id }, { status: 'OPEN', closedAt: null, closedById: null });
      } else {
        if (cur.status !== 'QUEUED') await this.convs.update({ id: conv.id }, { status: 'QUEUED', queuedAt: new Date(), closedAt: null, closedById: null });
        const holder = (await this.convs.findOneBy({ id: c.id }))?.assigneeId ?? null;
        await this.events.emitAsync(Events.CONVERSATION_QUEUED, { conversationId: conv.id, assigneeId: holder });
      }
    }
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
    return conv.id;
  }

  /**
   * `at`: when the first event happened — a synced (late) message must still be the latest one on a new conversation.
   * `fromPage`: the conversation starts with a message from the page, not from the customer (FR-4.1): it is created
   * DONE (not queued, not counted as closed); the customer's first message reopens and routes it as usual.
   */
  private async getOrCreate(page: Page, contactExternalId: string, o: { at?: Date; fromPage?: boolean } = {}) {
    let contact = await this.contacts.findOneBy({ pageId: page.id, externalId: contactExternalId });
    // a contact saved without a name (lookup failed, e.g. Meta had not listed the thread yet) gets one more try
    const retry = !!contact && (!contact.name || contact.name === DEFAULT_CONTACT_NAME) && !this.nameRetried.has(contact.id);
    if (retry) this.nameRetried.add(contact!.id);
    if (!contact || retry) {
      contact ??= this.contacts.create({ pageId: page.id, channel: page.channel, externalId: contactExternalId });
      try {
        const token = await this.pages.token(page.id);
        const p = await this.registry.get(page.channel).getProfile({ pageExternalId: page.externalId, pageToken: token, contactExternalId });
        if (p.name) contact.name = p.name;
        if (p.avatarUrl) contact.avatarUrl = (await this.ingest({ url: p.avatarUrl, type: 'image', name: 'avatar.jpg' })).url;
      } catch (err) {
        this.log.warn(`profile lookup failed for ${contactExternalId}: ${err.message}`);
      }
      const fresh = contact;
      // another server process (or a path outside handle) may have created it meanwhile: use that one
      contact = await this.contacts.save(fresh).catch(async (err) => {
        const other = await this.contacts.findOneBy({ pageId: page.id, externalId: contactExternalId });
        if (!other) throw err;
        if (fresh.name && (!other.name || other.name === DEFAULT_CONTACT_NAME)) await this.contacts.update({ id: other.id }, { name: fresh.name, avatarUrl: fresh.avatarUrl ?? other.avatarUrl });
        return this.contacts.findOneByOrFail({ id: other.id });
      });
    }
    let conv = await this.convs.findOne({ where: { contactId: contact.id, type: 'DM' }, order: { createdAt: 'DESC' } });
    let isNew = false;
    if (!conv) {
      isNew = true;
      conv = await this.convs.save(this.convs.create({
        pageId: page.id, contactId: contact.id, channel: page.channel, type: 'DM',
        ...(o.fromPage ? { status: 'DONE' as const, queuedAt: null } : { status: 'QUEUED' as const, queuedAt: new Date() }),
        // FR-9.4 / FR-9.5 — a chat on a sale's personal Zalo / Telegram account is theirs from the start (never queued, never routed)
        ...(OWNED_CHANNELS.includes(page.channel) && page.ownerUserId ? { assigneeId: page.ownerUserId, ...(o.fromPage ? {} : { status: 'OPEN' as const, queuedAt: null }) } : {}),
        lastMessageAt: o.at ?? new Date(),
      }));
      await this.conversations.addLabelByName(conv.id, SYSTEM_LABELS.INTAKE);
    }
    return { contact, conv, isNew };
  }
}
