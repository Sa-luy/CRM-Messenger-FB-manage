import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, MoreThan, Not, Repository } from 'typeorm';
import { Conversation, Message } from '../../database/entities';
import { AuthUser, CurrentUser, isAdmin } from '../../common/auth.decorators';
import { Events } from '../../common/events';
import { fold, preview } from '../../common/text.util';
import { GraphClient } from '../channels/facebook/graph.client';
import { PagesService } from '../pages/pages.service';
import { CommentsService } from './comments.service';
import { ConversationsService } from './conversations.service';

type Channel = 'MESSENGER' | 'INSTAGRAM' | 'TIKTOK';
export type PostFilter = '' | 'unread' | 'unanswered' | 'ad';
const PAGE_CONTACT = 'p:';
const STATS_TTL = 2 * 60_000;

export interface PostRow {
  postId: string; pageId: string; pageName: string; text: string | null; image: string | null; url: string; isAd: boolean;
  lastAt: string; lastFrom: string; lastPreview: string; unread: number; unanswered: number; commenters: number;
}

export interface CommentNode {
  id: string; conversationId: string; externalId: string | null; fromPage: boolean;
  author: { name: string; avatarUrl: string | null }; text: string | null; attachments: Message['attachments'];
  hidden: boolean; deleted: boolean; privateReplied: boolean; isNew: boolean; createdAt: Date;
  /** DM opened from this commenter (private reply), if any. */
  linkedConversationId: string | null;
  /** FR-1.8 — the sale handling this commenter (customer comments only). */
  assigneeId: string | null; assigneeName: string | null;
  replies: CommentNode[];
}

/**
 * FR-1.8 — the "Bình luận trên Facebook" tab, grouped like Meta Business Suite: one row per post, and the post with
 * all its comments and the page's answers nested under them. Built on the per-commenter COMMENT conversations.
 */
@Injectable()
export class CommentPostsService {
  private readonly stats = new Map<string, { at: number; v: { reactions: number | null; comments: number | null; createdAt: string | null } }>();

  constructor(
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly pages: PagesService,
    private readonly graph: GraphClient,
    private readonly comments: CommentsService,
    private readonly conversations: ConversationsService,
    private readonly events: EventEmitter2,
  ) {}

  async list(u: AuthUser, q: { channel?: Channel; filter?: PostFilter; q?: string }): Promise<PostRow[]> {
    const since = new Date(Date.now() - 180 * 24 * 3600_000);
    const rows = await this.convs.find({
      where: { type: 'COMMENT', channel: q.channel ?? 'MESSENGER', status: Not(In(['ARCHIVED', 'SPAM'])), lastMessageAt: MoreThan(since), page: { isActive: true } },
      relations: { contact: true, page: true }, order: { lastMessageAt: 'DESC' }, take: 3000,
    });
    const posts = new Map<string, { row: PostRow; hay: string[] }>();
    for (const c of rows) {
      if (!c.postId || !this.conversations.canAccess(c, u)) continue; // FR-1.8 a sale sees the comments handed to them
      let p = posts.get(c.postId);
      if (!p) {
        // rows are newest first: the first one of a post carries its latest activity and the freshest post info
        const who = c.lastMessageFromPage ? c.page.name : c.contact?.name ?? 'Khách';
        p = {
          row: {
            postId: c.postId, pageId: c.pageId, pageName: c.page.name, text: c.postText, image: c.postImage,
            url: c.postUrl ?? `https://www.facebook.com/${c.postId}`, isAd: !!c.postIsAd, lastAt: (c.lastMessageAt ?? c.createdAt).toISOString(),
            lastFrom: who, lastPreview: (c.lastMessagePreview ?? '').replace(/^💬\s*/, ''), unread: 0, unanswered: 0, commenters: 0,
          },
          hay: [c.postText ?? ''],
        };
        posts.set(c.postId, p);
      }
      p.row.unread += c.unreadCount;
      if (c.awaitingReply) p.row.unanswered++;
      p.row.commenters++;
      p.row.isAd ||= !!c.postIsAd;
      p.row.image ??= c.postImage;
      p.hay.push(c.contact?.name ?? '', c.lastMessagePreview ?? '');
    }
    const needle = fold(q.q?.trim() ?? '');
    return [...posts.values()]
      .filter(({ row, hay }) => {
        if (q.filter === 'unread' && !row.unread) return false;
        if (q.filter === 'unanswered' && !row.unanswered) return false;
        if (q.filter === 'ad' && !row.isAd) return false;
        return !needle || hay.some((h) => fold(h).includes(needle));
      })
      .slice(0, 150)
      .map((p) => p.row);
  }

  async get(u: AuthUser, postId: string) {
    const convs = (await this.convs.find({ where: { type: 'COMMENT', postId }, relations: { contact: true, page: true, assignee: true }, order: { createdAt: 'ASC' } }))
      .filter((c) => this.conversations.canAccess(c, u)); // FR-1.8 a sale sees the comments handed to them
    const head = convs.find((c) => c.page?.isActive) ?? convs[0];
    if (!head) throw new NotFoundException('Không tìm thấy bài viết');
    const msgs = await this.messages.find({
      where: { conversationId: In(convs.map((c) => c.id)), direction: In(['IN', 'OUT']) }, order: { createdAt: 'ASC' }, take: 3000,
    });
    const byConv = new Map(convs.map((c) => [c.id, c]));
    const pageAuthor = { name: head.page.name, avatarUrl: null };
    // the newest `unreadCount` customer comments of each commenter are the new ones
    const fresh = new Set<string>();
    for (const c of convs) {
      if (!c.unreadCount) continue;
      msgs.filter((m) => m.conversationId === c.id && m.direction === 'IN').slice(-c.unreadCount).forEach((m) => fresh.add(m.id));
    }
    const nodes = new Map<string, CommentNode>();
    const parentOf = new Map<string, string | null>();
    const lastInOf = new Map<string, string>(); // conversation → latest customer comment seen so far (replies stored before parents were kept)
    for (const m of msgs) {
      const c = byConv.get(m.conversationId)!;
      const fromPage = m.direction === 'OUT';
      nodes.set(m.id, {
        id: m.id, conversationId: m.conversationId, externalId: m.externalId, fromPage,
        author: fromPage ? pageAuthor : { name: c.contact?.name ?? m.senderName ?? 'Khách', avatarUrl: c.contact?.avatarUrl ?? null },
        text: m.text, attachments: m.attachments, hidden: m.hidden, deleted: m.deleted, privateReplied: m.privateReplied,
        isNew: fresh.has(m.id), createdAt: m.createdAt, linkedConversationId: fromPage ? null : c.linkedConversationId,
        assigneeId: fromPage ? null : c.assigneeId, assigneeName: fromPage ? null : c.assignee?.name ?? null, replies: [],
      });
      const parentExt = m.parentExternalId;
      const parent = parentExt ? msgs.find((x) => x.externalId === parentExt) : undefined;
      parentOf.set(m.id, parent?.id ?? (fromPage && !c.contact?.externalId.startsWith(PAGE_CONTACT) && !parentExt ? lastInOf.get(c.id) ?? null : null));
      if (!fromPage) lastInOf.set(c.id, m.id);
    }
    // Facebook shows two levels: every reply sits under its top-level comment
    const top = (id: string): string => { let cur = id; for (let i = 0; i < 20; i++) { const p = parentOf.get(cur); if (!p) return cur; cur = p; } return cur; };
    const roots: CommentNode[] = [];
    for (const [id, n] of nodes) {
      const root = top(id);
      if (root === id) roots.push(n);
      else nodes.get(root)!.replies.push(n);
    }
    roots.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)); // newest first, like Business Suite
    const stats = head.page.channel === 'TIKTOK' ? { reactions: null, comments: null, createdAt: null } : await this.postStats(head.pageId, postId); // FR-9.3 no Graph for TikTok
    return {
      post: {
        id: postId, pageId: head.pageId, pageName: head.page.name, channel: head.page.channel, text: head.postText, image: convs.find((c) => c.postImage)?.postImage ?? null,
        url: head.postUrl ?? `https://www.facebook.com/${postId}`, isAd: convs.some((c) => c.postIsAd), ...stats,
      },
      conversationIds: convs.map((c) => c.id),
      unread: convs.reduce((n, c) => n + c.unreadCount, 0),
      comments: roots,
    };
  }

  /** Reactions / comment totals from Facebook, best effort (cached a little). */
  private async postStats(pageId: string, postId: string) {
    const hit = this.stats.get(postId);
    if (hit && Date.now() - hit.at < STATS_TTL) return hit.v;
    const v = { reactions: null as number | null, comments: null as number | null, createdAt: null as string | null };
    try {
      const token = await this.pages.token(pageId);
      const r = await this.graph.request<{ created_time?: string; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }>(
        'GET', `${postId}?fields=created_time,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)`, token);
      v.reactions = r.reactions?.summary?.total_count ?? null;
      v.comments = r.comments?.summary?.total_count ?? null;
      v.createdAt = r.created_time ?? null;
    } catch { /* post gone or no access: the view works without numbers */ }
    this.stats.set(postId, { at: Date.now(), v });
    return v;
  }

  /** Opening a post marks read the comments of its sale (or all, for an admin). spec: FR-2.1 */
  async read(u: AuthUser, postId: string) {
    const unread = (await this.convs.find({ where: { type: 'COMMENT', postId, unreadCount: MoreThan(0) }, relations: { contact: true } }))
      .filter((c) => isAdmin(u) ? !c.assigneeId || c.assigneeId === u.id : c.assigneeId === u.id);
    if (!unread.length) return { ok: true, changed: 0 };
    await this.convs.update({ id: In(unread.map((c) => c.id)) }, { unreadCount: 0 });
    for (const c of unread) this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: c.id });
    return { ok: true, changed: unread.length };
  }

  /** Public answer under one comment (or under the thread a page answer belongs to). */
  async reply(messageId: string, text: string, actor: AuthUser) {
    text = (text ?? '').trim();
    if (!text) throw new BadRequestException('Nhập nội dung trả lời');
    const msg = await this.messages.findOneBy({ id: messageId });
    if (!msg?.externalId) throw new NotFoundException('Không tìm thấy bình luận');
    const conv = await this.conversations.getForWrite(msg.conversationId, actor);
    if (conv.type !== 'COMMENT') throw new BadRequestException('Không phải bình luận');
    return this.comments.publicReply(conv.page, conv, msg, text, actor);
  }

  /** New top-level comment by the page on the post ("Bình luận dưới tên Trang"). */
  async comment(postId: string, text: string, actor: AuthUser) {
    text = (text ?? '').trim();
    if (!text) throw new BadRequestException('Nhập nội dung bình luận');
    const any = (await this.convs.find({ where: { type: 'COMMENT', postId }, relations: { page: true, contact: true } })).find((c) => this.conversations.canAccess(c, actor));
    if (!any) throw new NotFoundException('Không tìm thấy bài viết');
    const page = any.page;
    const token = await this.pages.token(page.id);
    const r = await this.graph.request<{ id: string }>('POST', `${postId}/comments`, token, { message: text });
    const conv = await this.comments.pageThread(page, postId);
    const who = { senderType: 'AGENT' as const, senderUserId: actor.id, senderName: actor.name };
    const echo = await this.messages.findOneBy({ externalId: r.id }); // the feed webhook may have been faster
    const m = echo
      ? (await this.messages.update({ id: echo.id }, who), { ...echo, ...who })
      : await this.messages.save(this.messages.create({ conversationId: conv.id, externalId: r.id, direction: 'OUT', ...who, text, status: 'SENT' }));
    await this.convs.update({ id: conv.id }, { lastMessageAt: new Date(), lastMessagePreview: `💬 ${preview(text)}`, lastMessageFromPage: true });
    this.events.emit(Events.MESSAGE_CREATED, { conversationId: conv.id, messageId: m.id });
    return m;
  }
}

@Controller('comments')
export class CommentPostsController {
  constructor(private readonly svc: CommentPostsService) {}

  @Get('posts') list(@CurrentUser() u: AuthUser, @Query('channel') channel?: Channel, @Query('filter') filter?: PostFilter, @Query('q') q?: string) {
    return this.svc.list(u, { channel: channel === 'INSTAGRAM' || channel === 'TIKTOK' ? channel : 'MESSENGER', filter, q });
  }
  @Get('posts/:postId') get(@CurrentUser() u: AuthUser, @Param('postId') postId: string) { return this.svc.get(u, postId); }
  @Post('posts/:postId/read') read(@CurrentUser() u: AuthUser, @Param('postId') postId: string) { return this.svc.read(u, postId); }
  @Post('posts/:postId/comment') comment(@Param('postId') postId: string, @Body() b: { text?: string }, @CurrentUser() u: AuthUser) {
    return this.svc.comment(postId, b?.text ?? '', u);
  }
  @Post('messages/:messageId/reply') reply(@Param('messageId') id: string, @Body() b: { text?: string }, @CurrentUser() u: AuthUser) {
    return this.svc.reply(id, b?.text ?? '', u);
  }
}
