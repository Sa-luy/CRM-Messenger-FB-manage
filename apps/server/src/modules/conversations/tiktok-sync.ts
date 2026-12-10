import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository } from 'typeorm';
import { Conversation, Message, Page } from '../../database/entities';
import { CommentEvent } from '../channels/core/channel.types';
import { TikTokApi, TikTokComment, TikTokVideo } from '../channels/tiktok/tiktok.api';
import { CommentsService } from './comments.service';

/** FR-9.3 — one TikTok comment (or reply) as a channel-agnostic comment event. The account's own comments use the page id. */
export function tiktokCommentEvent(page: Pick<Page, 'externalId'>, video: TikTokVideo | undefined, c: TikTokComment, parentId?: string): CommentEvent {
  return {
    pageExternalId: page.externalId,
    verb: 'add',
    commentId: c.comment_id,
    postId: String(c.video_id ?? video?.item_id),
    parentId: parentId ?? c.parent_comment_id ?? undefined,
    fromId: c.owner ? page.externalId : (c.unique_identifier || c.user_id || c.username),
    fromName: c.display_name || (c.username ? `@${c.username}` : undefined),
    fromAvatar: c.profile_image,
    text: c.text,
    photo: c.image_url,
    post: video ? { permalinkUrl: video.share_url, text: video.caption, image: video.thumbnail_url } : undefined,
    synced: true,
    timestamp: Number(c.create_time) * 1000,
  };
}

/**
 * spec: FR-9.3 — TikTok comments are polled (every 2 minutes, like the Facebook fallback sync): the newest videos and the
 * videos with comment threads active in the last 3 days; per video the newest 30 comments (+ their replies when a
 * comment has more than TikTok returns inline). Only comments newer than the last pass are handled.
 */
@Injectable()
export class TikTokCommentSync {
  private readonly log = new Logger('TikTokSync');
  private running = false;
  private since = new Map<string, number>();
  private warnedAt = new Map<string, number>();
  constructor(
    @InjectRepository(Page) private readonly pagesRepo: Repository<Page>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly api: TikTokApi,
    private readonly comments: CommentsService,
  ) {}

  @Interval(120_000)
  async tick() {
    // TikTok has no comment webhook here: this pass is the only way comments come in, so it runs whatever the
    // "Bình luận" automation switch says (that switch only governs automatic replies / hiding, checked in CommentsService)
    if (this.running || process.env.NODE_ENV === 'test' || process.env.MESSAGE_SYNC === 'off') return;
    this.running = true;
    try {
      for (const p of await this.pagesRepo.findBy({ isActive: true, channel: 'TIKTOK' })) {
        await this.syncPage(p).catch((e) => {
          if (Date.now() - (this.warnedAt.get(p.id) ?? 0) > 3600_000) { this.warnedAt.set(p.id, Date.now()); this.log.warn(`TikTok sync ${p.name}: ${e.message}`); }
        });
      }
    } finally {
      this.running = false;
    }
  }

  async syncPage(page: Page) {
    const started = Date.now();
    // first pass after a (re)start: the last 24 hours — or the last 7 days for a newly connected account, so its recent
    // comments show up; automatic replies still only touch fresh comments (comments.maxAgeMinutes)
    const newAccount = !(await this.convs.existsBy({ pageId: page.id }));
    const since = (this.since.get(page.id) ?? started - (newAccount ? 7 * 24 : 24) * 3600_000) - 5 * 60_000;
    const videos = new Map<string, TikTokVideo | undefined>();
    for (const v of await this.api.videos(page, 10)) videos.set(v.item_id, v);
    const threeDays = new Date(started - 3 * 24 * 3600_000);
    const active = await this.convs.find({ select: { postId: true }, where: { pageId: page.id, type: 'COMMENT', lastMessageAt: MoreThan(threeDays) }, take: 200 });
    for (const c of active) if (c.postId && !videos.has(c.postId) && videos.size < 20) videos.set(c.postId, undefined);

    const events: CommentEvent[] = [];
    for (const [videoId, video] of videos) {
      const list = await this.api.comments(page, videoId).catch((e) => { this.log.debug(`comments ${videoId}: ${e.message}`); return []; });
      const found: CommentEvent[] = [];
      for (const c of list) {
        const inline = c.reply_list ?? [];
        // replies: TikTok inlines at most 3; ask for the rest only when a comment has more
        const replies = (c.replies ?? 0) > inline.length
          ? await this.api.replies(page, videoId, c.comment_id).catch(() => inline)
          : inline;
        found.push(tiktokCommentEvent(page, video, { ...c, video_id: c.video_id ?? videoId }));
        for (const r of replies) found.push(tiktokCommentEvent(page, video, { ...r, video_id: r.video_id ?? videoId }, c.comment_id));
      }
      const fresh = found.filter((e) => e.timestamp >= since);
      if (!fresh.length) continue;
      const known = new Set((await this.messages.find({ select: { externalId: true }, where: { externalId: In(fresh.map((e) => e.commentId)) } })).map((m) => m.externalId));
      events.push(...fresh.filter((e) => !known.has(e.commentId)));
    }
    events.sort((a, b) => a.timestamp - b.timestamp);
    if (events.length) this.log.log(`TikTok ${page.name}: ${events.length} new comment(s)`);
    await this.comments.handleMany(events);
    this.since.set(page.id, started);
    return events.length;
  }
}
