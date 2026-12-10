import { BadRequestException, Body, Controller, Injectable, Logger, NotFoundException, Param, Post } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { LessThanOrEqual, MoreThan, Not, IsNull, Repository } from 'typeorm';
import { Contact, Conversation, Message, Page } from '../../database/entities';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';
import { Events } from '../../common/events';
import { preview } from '../../common/text.util';
import { findNegative } from '../../common/negative';
import { addSystemMessage } from '../../database/system-message';
import { CommentEvent } from '../channels/core/channel.types';
import { GraphClient, GraphError } from '../channels/facebook/graph.client';
import { PagesService } from '../pages/pages.service';
import { MediaService } from '../media/media.service';
import { SettingsService } from '../settings/settings.service';
import { TikTokApi } from '../channels/tiktok/tiktok.api';
import { findPhones } from '../leads/extractors/phone.extractor';
import { ConversationsService } from './conversations.service';
import { InboundService } from './inbound.service';

interface PostInfo { text: string | null; image: string | null; url: string; isAd: boolean }
const POST_TTL = 10 * 60_000;
/** Contacts made from comments: Facebook gives the commenter's id, not their Messenger id (PSID). */
const commenterId = (fromId: string) => `c:${fromId}`;

/**
 * FR-1.8 — when the automatic private message fails for a passing reason (#10: another app, e.g. Meta AI, holds the
 * customer's Messenger thread for now; Meta busy / rate limited), it is tried again after these delays (minutes).
 * PRIVATE_RETRY_DELAYS (seconds, comma separated) overrides them for tests.
 */
const RETRY_MINUTES = [2, 5, 15, 30, 60, 120, 240];
const retryDelays = () => process.env.PRIVATE_RETRY_DELAYS?.split(',').map((x) => Number(x) * 1000) ?? RETRY_MINUTES.map((m) => m * 60_000);
const minutes = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} phút` : `${Math.round(ms / 1000)} giây`);
export function retryablePrivateError(err: any): boolean {
  if (err instanceof GraphError) {
    const code = (err.body as any)?.error?.code;
    return err.status >= 500 || [1, 2, 4, 10, 17, 32, 613].includes(code);
  }
  return !(err instanceof BadRequestException); // network trouble yes, our own refusals (7 days, already sent) no
}

/** Why a comment is hidden automatically ('' = keep it visible). */
export function hideReason(text: string | undefined, s: { hidePhone: boolean; hideNegative: boolean }, negativeKeywords: string[]): string {
  if (s.hidePhone && findPhones(text ?? '').length) return 'có số điện thoại';
  if (s.hideNegative && findNegative(text, negativeKeywords).length) return 'có từ khoá tiêu cực';
  return '';
}
export const fillName = (t: string, name: string | null | undefined) => t.replace(/\{name\}/g, (name ?? '').trim() || 'anh/chị');

/**
 * FR-1.8 — comments on the page's posts and ads. Each commenter × post is one COMMENT conversation, routed to a sale
 * like a Messenger chat (sales see only the comments handed to them). A new comment can get, automatically: one private message in Messenger (which opens the
 * customer's DM, linked back to the comment and the post / ad), one public reply, and is hidden when it shows a phone
 * number or negative words. Sales can do the same by hand from the comment thread.
 */
@Injectable()
export class CommentsService {
  private readonly log = new Logger(CommentsService.name);
  private readonly postCache = new Map<string, { at: number; info: PostInfo }>();

  constructor(
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly pages: PagesService,
    private readonly media: MediaService,
    private readonly graph: GraphClient,
    private readonly settings: SettingsService,
    private readonly inbound: InboundService,
    private readonly conversations: ConversationsService,
    private readonly events: EventEmitter2,
    private readonly tiktok: TikTokApi,
  ) {}

  /** Sequential, like messages, so a thread keeps its order. */
  async handleMany(events: CommentEvent[]) {
    for (const e of events) {
      try {
        await this.handle(e);
      } catch (err) {
        this.log.error(`comment ${e.verb} ${e.commentId}: ${err?.stack ?? err}`);
      }
    }
  }

  async handle(e: CommentEvent) {
    const page = await this.pages.findByExternalId(e.pageExternalId);
    if (!page) return;
    const existing = await this.messages.findOneBy({ externalId: e.commentId });
    if (existing && e.verb !== 'add') {
      const patch: Partial<Message> =
        e.verb === 'remove' ? { deleted: true }
        : e.verb === 'hide' ? { hidden: true }
        : e.verb === 'unhide' ? { hidden: false }
        : { text: e.text ?? existing.text };
      await this.messages.update({ id: existing.id }, patch);
      this.events.emit(Events.MESSAGE_CREATED, { conversationId: existing.conversationId, messageId: existing.id });
      return;
    }
    if (existing || (e.verb !== 'add' && e.verb !== 'edited')) return;
    if (e.fromId && e.fromId === page.externalId) return this.onPageComment(page, e);
    if (!e.fromId) return this.log.warn(`comment ${e.commentId} without author — the page token needs pages_read_user_content`);

    const contact = await this.contact(page, e.fromId, e.fromName, e.fromAvatar);
    const post = await this.post(page, e.postId, e.post);
    const at = e.synced ? new Date(e.timestamp) : new Date();
    let conv = await this.convs.findOne({ where: { contactId: contact.id, type: 'COMMENT', postId: e.postId } });
    if (!conv) {
      conv = await this.convs.save(this.convs.create({
        pageId: page.id, contactId: contact.id, channel: page.channel, type: 'COMMENT', status: 'QUEUED', queuedAt: new Date(), lastMessageAt: at,
        postId: e.postId, postText: post.text, postImage: post.image, postUrl: post.url, postIsAd: post.isAd,
      }));
    }
    const photo = e.photo ? await this.media.ingestRemote(e.photo, 'image', 'binh-luan.jpg').catch(() => null) : null;
    const msg = await this.messages.save(this.messages.create({
      conversationId: conv.id, externalId: e.commentId, direction: 'IN', senderType: 'CUSTOMER', senderName: contact.name,
      text: e.text ?? null, attachments: photo ? [photo] : null, status: 'RECEIVED', parentExternalId: e.parentId ?? null, ...(e.synced ? { createdAt: at } : {}),
    }));
    await this.convs.update({ id: conv.id }, {
      lastMessageAt: at, lastCustomerMessageAt: at, lastMessagePreview: `💬 ${preview(e.text, photo ? [photo] : undefined)}`,
      lastMessageFromPage: false, awaitingReply: true, unreadCount: conv.unreadCount + 1,
      // a commenter writing again: back to their sale, or to the queue when nobody has them yet
      ...(conv.status === 'SPAM' ? {} : conv.assigneeId ? { status: 'OPEN' as const } : conv.status === 'QUEUED' ? {} : { status: 'QUEUED' as const, queuedAt: new Date() }),
      // posts can be boosted later: refresh what we know about it
      postText: post.text, postImage: post.image ?? conv.postImage, postUrl: post.url, postIsAd: post.isAd || conv.postIsAd,
    });
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: msg.id });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
    this.events.emit(Events.COMMENT_RECEIVED, { conversationId: conv.id, messageId: msg.id });
    // routed before the automatic private message, so the Messenger chat it opens goes to the same sale
    if (conv.status !== 'SPAM') await this.events.emitAsync(Events.CONVERSATION_QUEUED, { conversationId: conv.id }).catch((err) => this.log.error(err));
    if (conv.status !== 'SPAM') await this.auto(page, await this.convs.findOneByOrFail({ id: conv.id }), msg, contact, e);
  }

  /** Automatic actions on a fresh customer comment (settings → Bình luận). */
  private async auto(page: Page, conv: Conversation, msg: Message, contact: Contact, e: CommentEvent) {
    const s = this.settings.get('comments');
    if (!s.enabled) return;
    const age = Date.now() - e.timestamp;
    if (age > s.maxAgeMinutes * 60_000) return; // late webhook / first sync: never message people about old comments
    const reason = hideReason(e.text, s, this.settings.get('chat.negativeKeywords'));
    const fail = (what: string) => (err: Error) =>
      addSystemMessage(this.messages, this.events, conv.id, `⚠️ Không ${what} được: ${err.message}`).then(() => undefined);
    // once per commenter and post, so a customer writing three comments gets one message
    if (s.privateReply && !conv.privateRepliedAt && page.channel === 'MESSENGER') { // FR-9.3 TikTok has no private reply
      await this.privateReply(page, conv, msg, fillName(s.privateText, contact.name), null).catch((err) => this.privateFailed(conv, err, 0));
    }
    if (!reason && s.publicReply && !conv.publicRepliedAt) await this.publicReply(page, conv, msg, fillName(s.publicText, contact.name), null).catch(fail('tự trả lời bình luận'));
    if (reason) await this.setHidden(page, conv, msg, true, null, reason).catch(fail('tự ẩn bình luận'));
  }

  /** Messenger message to the commenter (Meta: one per comment, within 7 days). Returns the DM conversation. */
  async privateReply(page: Page, conv: Conversation, msg: Message, text: string, actor: AuthUser | null): Promise<string | null> {
    if (page.channel !== 'MESSENGER' && page.channel !== 'INSTAGRAM') throw new BadRequestException('Kênh này không có nhắn riêng từ bình luận');
    if (msg.privateReplied) throw new BadRequestException('Bình luận này đã được nhắn riêng (Meta chỉ cho nhắn riêng 1 lần cho mỗi bình luận)');
    if (Date.now() - new Date(msg.createdAt).getTime() > 7 * 24 * 3600_000) throw new BadRequestException('Bình luận đã quá 7 ngày — Meta không cho nhắn riêng nữa');
    const token = await this.pages.token(page.id);
    const r = await this.graph.request<{ recipient_id?: string; message_id?: string }>('POST', `${page.externalId}/messages`, token, {
      recipient: { comment_id: msg.externalId }, message: { text },
    });
    await this.messages.update({ id: msg.id }, { privateReplied: true });
    await this.convs.update({ id: conv.id }, { privateRepliedAt: new Date(), privateRetryAt: null });
    const senderName = actor ? actor.name : `${page.name} (tự động)`;
    let dm: string | null = null;
    if (r.recipient_id) {
      dm = await this.inbound.linkFromComment(page, r.recipient_id, {
        commentConv: conv, commentId: msg.externalId!, commentText: msg.text, replyText: text, mid: r.message_id,
        senderName, senderUserId: actor?.id ?? null,
      });
      await this.convs.update({ id: conv.id }, { linkedConversationId: dm });
    }
    await addSystemMessage(this.messages, this.events, conv.id, `✉️ ${actor ? actor.name : 'Tự động'} đã nhắn riêng cho khách: "${text.slice(0, 200)}"`);
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: msg.id });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
    return dm;
  }

  /** FR-1.8 — the automatic private message failed (`tries` = retries already made): plan the next try or give up. */
  private async privateFailed(conv: Conversation, err: any, tries: number) {
    if (err instanceof GraphError && (err.body as any)?.error?.code === 10900) {
      // #10900: another app (Meta AI, Business Suite) already messaged this commenter privately — the talk is in Messenger now
      await this.messages.update({ conversationId: conv.id, direction: 'IN', privateReplied: false }, { privateReplied: true });
      await this.convs.update({ id: conv.id }, { privateRepliedAt: new Date(), privateRetryAt: null, privateRetries: tries });
      await addSystemMessage(this.messages, this.events, conv.id, '✉️ Khách đã được nhắn riêng từ ứng dụng khác của Meta (Meta AI / Business Suite) — tiếp tục trong Messenger.');
      this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
      return;
    }
    const delays = retryDelays();
    const again = retryablePrivateError(err) && tries < delays.length;
    await this.convs.update({ id: conv.id }, { privateRetries: tries, privateRetryAt: again ? new Date(Date.now() + delays[tries]) : null });
    // one note when it first fails and one when we stop, not one per try
    const text = again
      ? (tries === 0 ? `⚠️ Không tự nhắn riêng được: ${err.message} — sẽ tự gửi lại sau ${minutes(delays[0])} (tối đa ${delays.length} lần).` : null)
      : tries === 0
        ? `⚠️ Không tự nhắn riêng được: ${err.message}`
        : `⚠️ Đã tự gửi lại ${tries} lần, vẫn không nhắn riêng được: ${err.message} — có thể bấm "Nhắn riêng" để thử tay.`;
    if (text) await addSystemMessage(this.messages, this.events, conv.id, text);
  }

  private retrying = false;

  /** FR-1.8 — try the failed automatic private messages again when their time comes. */
  @Interval(15_000)
  async retryPrivate() {
    if (this.retrying) return;
    this.retrying = true;
    try {
      const due = await this.convs.find({ where: { type: 'COMMENT', privateRepliedAt: IsNull(), privateRetryAt: LessThanOrEqual(new Date()) }, relations: { page: true, contact: true }, take: 20 });
      for (const conv of due) {
        const s = this.settings.get('comments');
        const tries = conv.privateRetries + 1;
        await this.convs.update({ id: conv.id }, { privateRetryAt: null, privateRetries: tries });
        if (!s.enabled || !s.privateReply || conv.status === 'SPAM' || !conv.page?.isActive) continue;
        // Meta: one private message per comment, within 7 days — use the customer's newest comment that can still get one
        const msg = await this.messages.findOne({
          where: { conversationId: conv.id, direction: 'IN', externalId: Not(IsNull()), deleted: false, privateReplied: false, createdAt: MoreThan(new Date(Date.now() - 7 * 24 * 3600_000)) },
          order: { createdAt: 'DESC' },
        });
        if (!msg) continue;
        await this.privateReply(conv.page, conv, msg, fillName(s.privateText, conv.contact?.name), null)
          .then(() => this.log.log(`private reply ${conv.id} sent on try ${tries + 1}`))
          .catch((err) => this.privateFailed(conv, err, tries));
      }
    } catch (e) {
      this.log.error(e);
    } finally {
      this.retrying = false;
    }
  }

  /** Public answer under the comment (replying to an answer goes into the same Facebook thread). */
  async publicReply(page: Page, conv: Conversation, target: Message, text: string, actor: AuthUser | null) {
    const r = page.channel === 'TIKTOK' // FR-9.3 — TikTok replies are one level deep: answer under the top-level comment
      ? await this.tiktok.reply(page, conv.postId!, target.parentExternalId ?? target.externalId!, text)
      : await this.graph.request<{ id: string }>('POST', `${target.externalId}/comments`, await this.pages.token(page.id), { message: text });
    const who = { senderType: actor ? 'AGENT' as const : 'BOT' as const, senderUserId: actor?.id ?? null, senderName: actor ? actor.name : `${page.name} (tự động)` };
    const echo = await this.messages.findOneBy({ externalId: r.id }); // the feed webhook may have been faster
    let m: Message | null = echo;
    if (echo) await this.messages.update({ id: echo.id }, { ...who, parentExternalId: echo.parentExternalId ?? target.externalId });
    else {
      m = await this.messages.save(this.messages.create({
        conversationId: conv.id, externalId: r.id, direction: 'OUT', ...who, text, status: 'SENT', parentExternalId: target.externalId,
      })).catch(() => null);
    }
    const now = new Date();
    await this.convs.update({ id: conv.id }, {
      lastMessageAt: now, lastMessagePreview: `💬 ${preview(text)}`, lastMessageFromPage: true, awaitingReply: false,
      ...(actor ? { unreadCount: 0, firstResponseAt: conv.firstResponseAt ?? now } : { publicRepliedAt: now }),
    });
    if (m) this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: m.id });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: conv.id });
    return m;
  }

  async setHidden(page: Page, conv: Conversation, msg: Message, hidden: boolean, actor: AuthUser | null, reason = '') {
    if (page.channel === 'TIKTOK') await this.tiktok.hide(page, conv.postId!, msg.externalId!, hidden); // FR-9.3
    else await this.graph.request('POST', `${msg.externalId}`, await this.pages.token(page.id), { is_hidden: hidden });
    await this.messages.update({ id: msg.id }, { hidden });
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: msg.id });
    if (!actor) await addSystemMessage(this.messages, this.events, conv.id, `🙈 Đã tự ẩn bình luận${reason ? ` (${reason})` : ''} — chỉ khách và bạn bè của khách còn thấy.`);
  }

  /** The page answered on Facebook itself: show it in the thread it belongs to. */
  private async onPageComment(page: Page, e: CommentEvent) {
    const parent = e.parentId ? await this.messages.findOneBy({ externalId: e.parentId }) : null;
    if (!parent) {
      // a top-level comment by the page itself, on a post we follow: keep it with the post (FR-1.8 post view)
      if (!e.parentId && e.postId && await this.convs.existsBy({ pageId: page.id, type: 'COMMENT', postId: e.postId })) {
        const conv = await this.pageThread(page, e.postId);
        const m = await this.messages.save(this.messages.create({
          conversationId: conv.id, externalId: e.commentId, direction: 'OUT', senderType: 'AGENT',
          senderName: `${page.name} (${page.channel === 'TIKTOK' ? 'TikTok' : 'Facebook'})`, text: e.text ?? null, status: 'SENT', ...(e.synced ? { createdAt: new Date(e.timestamp) } : {}),
        })).catch(() => null);
        if (m) this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: m.id });
      }
      return;
    }
    const m = await this.messages.save(this.messages.create({
      conversationId: parent.conversationId, externalId: e.commentId, direction: 'OUT', senderType: 'AGENT',
      senderName: `${page.name} (${page.channel === 'TIKTOK' ? 'TikTok' : 'Facebook'})`, text: e.text ?? null, status: 'SENT', parentExternalId: e.parentId ?? null,
    })).catch(() => null); // our own reply, saved by publicReply in the meantime
    if (!m) return;
    await this.convs.update({ id: parent.conversationId }, { lastMessageAt: new Date(), lastMessagePreview: `💬 ${preview(e.text)}`, lastMessageFromPage: true, awaitingReply: false });
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: parent.conversationId, messageId: m.id });
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: parent.conversationId });
  }

  /**
   * FR-1.8 — the page's own top-level comments on a post live in one ARCHIVED COMMENT conversation whose contact is
   * the page itself: it never shows in the lists or counts, only in the post view.
   */
  async pageThread(page: Page, postId: string) {
    const externalId = `p:${page.externalId}`;
    const contact = await this.contacts.findOneBy({ pageId: page.id, externalId })
      ?? await this.contacts.save(this.contacts.create({ pageId: page.id, channel: page.channel, externalId, name: page.name }))
        .catch(async () => (await this.contacts.findOneBy({ pageId: page.id, externalId }))!);
    const found = await this.convs.findOneBy({ contactId: contact.id, type: 'COMMENT', postId });
    if (found) return found;
    const any = await this.convs.findOneBy({ pageId: page.id, type: 'COMMENT', postId });
    return this.convs.save(this.convs.create({
      pageId: page.id, contactId: contact.id, channel: page.channel, type: 'COMMENT', status: 'ARCHIVED', lastMessageAt: new Date(),
      postId, postText: any?.postText ?? null, postImage: any?.postImage ?? null, postUrl: any?.postUrl ?? null, postIsAd: any?.postIsAd ?? false,
    }));
  }

  private async contact(page: Page, fromId: string, fromName?: string, avatar?: string) {
    const externalId = commenterId(fromId);
    let c = await this.contacts.findOneBy({ pageId: page.id, externalId });
    if (c) {
      if (fromName && c.name !== fromName) { c.name = fromName; await this.contacts.update({ id: c.id }, { name: fromName }); }
      return c;
    }
    c = this.contacts.create({ pageId: page.id, channel: page.channel, externalId, name: fromName ?? 'Người bình luận' });
    try {
      if (page.channel === 'TIKTOK') { // FR-9.3 — TikTok sends the commenter's picture with the comment
        if (avatar) c.avatarUrl = (await this.media.ingestRemote(avatar, 'image', 'avatar.jpg')).url;
        return this.contacts.save(c).catch(async () => (await this.contacts.findOneBy({ pageId: page.id, externalId }))!);
      }
      const token = await this.pages.token(page.id);
      const p = await this.graph.request<{ data?: { url?: string; is_silhouette?: boolean } }>('GET', `${fromId}/picture?redirect=false&type=normal`, token);
      if (p.data?.url && !p.data.is_silhouette) c.avatarUrl = (await this.media.ingestRemote(p.data.url, 'image', 'avatar.jpg')).url;
    } catch { /* avatars of commenters are often not readable — the name is enough */ }
    return this.contacts.save(c).catch(async () => (await this.contacts.findOneBy({ pageId: page.id, externalId }))!);
  }

  /** Post text / picture / link, and whether it is an ad (dark post, or boosted). */
  private async post(page: Page, postId: string, hint?: CommentEvent['post']): Promise<PostInfo> {
    const hit = this.postCache.get(postId);
    if (hit && Date.now() - hit.at < POST_TTL) return hit.info;
    if (page.channel === 'TIKTOK') return this.tiktokPost(page, postId, hint); // FR-9.3
    const token = await this.pages.token(page.id);
    type P = { message?: string; full_picture?: string; permalink_url?: string; is_published?: boolean; promotion_status?: string };
    const p: P = await this.graph.request<P>('GET', `${postId}?fields=message,full_picture,permalink_url,is_published,promotion_status`, token)
      .catch(() => this.graph.request<P>('GET', `${postId}?fields=message,full_picture,permalink_url`, token))
      .catch(() => ({}));
    const promo = p.promotion_status ?? hint?.promotionStatus;
    const isAd = p.is_published === false || hint?.isPublished === false || ['active', 'inactive', 'extendable', 'finished'].includes(promo ?? '');
    let image: string | null = null;
    if (p.full_picture) image = await this.media.ingestRemote(p.full_picture, 'image', 'bai-viet.jpg').then((m) => m.url).catch(() => null);
    const info: PostInfo = {
      text: p.message?.slice(0, 2000) ?? null, image, isAd,
      url: p.permalink_url ?? hint?.permalinkUrl ?? `https://www.facebook.com/${postId}`,
    };
    this.postCache.set(postId, { at: Date.now(), info });
    return info;
  }

  /** FR-9.3 — caption / thumbnail / link of a TikTok video (from the comment sync, else asked to TikTok). */
  private async tiktokPost(page: Page, videoId: string, hint?: CommentEvent['post']): Promise<PostInfo> {
    let h = hint;
    if (!h?.text && !h?.image) {
      const v = await this.tiktok.video(page, videoId).catch(() => null);
      h = v ? { permalinkUrl: v.share_url, text: v.caption, image: v.thumbnail_url } : h;
    }
    const image = h?.image ? await this.media.ingestRemote(h.image, 'image', 'video.jpg').then((m) => m.url).catch(() => null) : null;
    const info: PostInfo = { text: h?.text?.slice(0, 2000) ?? null, image, isAd: false, url: h?.permalinkUrl ?? `https://www.tiktok.com/video/${videoId}` };
    this.postCache.set(videoId, { at: Date.now(), info });
    return info;
  }

  // ---- manual actions (comment thread) ----

  private async target(conversationId: string, messageId: string, actor: AuthUser) {
    const conv = await this.conversations.getForWrite(conversationId, actor);
    if (conv.type !== 'COMMENT') throw new BadRequestException('Không phải bình luận');
    const msg = await this.messages.findOneBy({ id: messageId, conversationId });
    if (!msg || msg.direction !== 'IN' || !msg.externalId) throw new NotFoundException('Không tìm thấy bình luận');
    return { conv, msg, page: conv.page };
  }

  async hideByUser(conversationId: string, messageId: string, hidden: boolean, actor: AuthUser) {
    const { conv, msg, page } = await this.target(conversationId, messageId, actor);
    await this.setHidden(page, conv, msg, hidden, actor);
    return { ok: true, hidden };
  }

  async privateByUser(conversationId: string, messageId: string, text: string, actor: AuthUser) {
    text = (text ?? '').trim();
    if (!text) throw new BadRequestException('Nhập nội dung tin nhắn');
    const { conv, msg, page } = await this.target(conversationId, messageId, actor);
    return { conversationId: await this.privateReply(page, conv, msg, text, actor) };
  }

  /** Composer in a comment thread: public answer to the customer's latest comment. */
  async replyByUser(conv: Conversation, text: string, actor: AuthUser) {
    const last = await this.messages.findOne({
      where: { conversationId: conv.id, direction: 'IN', externalId: Not(IsNull()), deleted: false }, order: { createdAt: 'DESC' },
    });
    if (!last) throw new BadRequestException('Không có bình luận nào để trả lời');
    const m = await this.publicReply(conv.page, conv, last, text, actor);
    return m ? [m] : [];
  }
}

@Controller('conversations')
export class CommentsController {
  constructor(private readonly svc: CommentsService) {}

  @Post(':id/comments/:messageId/hide')
  hide(@Param('id') id: string, @Param('messageId') mid: string, @Body() b: { hidden?: boolean }, @CurrentUser() u: AuthUser) {
    return this.svc.hideByUser(id, mid, b?.hidden !== false, u);
  }

  @Post(':id/comments/:messageId/private-reply')
  privateReply(@Param('id') id: string, @Param('messageId') mid: string, @Body() b: { text?: string }, @CurrentUser() u: AuthUser) {
    return this.svc.privateByUser(id, mid, b?.text ?? '', u);
  }
}

type GraphComment = { id: string; created_time: string; message?: string; from?: { id: string; name?: string }; parent?: { id: string }; attachment?: { media?: { image?: { src?: string } } } };

/**
 * FR-1.8 — backup for missed `feed` webhooks: every 2 minutes read the newest comments of the posts that moved
 * (recent page posts, posts with comment threads or ads seen in the last 3 days) and feed what is missing through
 * the same path. Auto actions still only apply to comments younger than comments.maxAgeMinutes.
 */
@Injectable()
export class CommentSyncService {
  private readonly log = new Logger(CommentSyncService.name);
  private readonly since = new Map<string, number>();
  private running = false;
  private warnedAt = 0;

  constructor(
    @InjectRepository(Page) private readonly pagesRepo: Repository<Page>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly pages: PagesService,
    private readonly graph: GraphClient,
    private readonly comments: CommentsService,
    private readonly settings: SettingsService,
  ) {}

  @Interval(120_000)
  async tick() {
    if (this.running || process.env.NODE_ENV === 'test' || process.env.MESSAGE_SYNC === 'off' || !this.settings.get('comments').enabled) return;
    this.running = true;
    try {
      for (const p of await this.pagesRepo.findBy({ isActive: true, channel: 'MESSENGER' })) {
        await this.syncPage(p).catch((e) => {
          if (Date.now() - this.warnedAt > 3600_000) { this.warnedAt = Date.now(); this.log.warn(`comment sync ${p.name}: ${e.message}`); }
        });
      }
    } finally {
      this.running = false;
    }
  }

  async syncPage(page: Page) {
    const started = Date.now();
    const since = (this.since.get(page.id) ?? started - 30 * 60_000) - 2 * 60_000;
    const token = await this.pages.token(page.id);
    const posts = new Set<string>();
    const recent = await this.graph.request<{ data: { id: string; updated_time?: string }[] }>(
      'GET', `${page.externalId}/published_posts?fields=id,updated_time&limit=10`, token);
    for (const p of recent.data ?? []) if (!p.updated_time || new Date(p.updated_time).getTime() >= since) posts.add(p.id);
    const threeDays = new Date(started - 3 * 24 * 3600_000);
    for (const c of await this.convs.find({ select: { postId: true, adPostId: true }, where: [
      { pageId: page.id, type: 'COMMENT', lastMessageAt: MoreThan(threeDays) },
      { pageId: page.id, adPostId: Not(IsNull()), adAt: MoreThan(threeDays) },
    ], take: 200 })) {
      if (c.postId) posts.add(c.postId);
      // ads: Meta gives the page-less story id; comments live on "<page>_<post>"
      if (c.adPostId) posts.add(c.adPostId.includes('_') ? c.adPostId : `${page.externalId}_${c.adPostId}`);
    }
    const events: CommentEvent[] = [];
    for (const postId of posts) {
      const r = await this.graph.request<{ data: GraphComment[] }>('GET',
        `${postId}/comments?filter=stream&order=reverse_chronological&limit=50&fields=id,created_time,message,from,parent{id},attachment{media}`, token)
        .catch(() => ({ data: [] as GraphComment[] }));
      for (const c of r.data ?? []) {
        const t = new Date(c.created_time).getTime();
        if (t < since) break;
        if (await this.messages.existsBy({ externalId: c.id })) continue;
        events.push({
          pageExternalId: page.externalId, verb: 'add', commentId: c.id, postId, parentId: c.parent?.id,
          fromId: c.from?.id, fromName: c.from?.name, text: c.message, photo: c.attachment?.media?.image?.src, synced: true, timestamp: t,
        });
      }
    }
    events.sort((a, b) => a.timestamp - b.timestamp);
    if (events.length) this.log.log(`comment sync ${page.name}: ${events.length} missed comment(s)`);
    await this.comments.handleMany(events);
    this.since.set(page.id, started);
    return events.length;
  }
}
