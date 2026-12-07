import { Injectable, OnModuleInit } from '@nestjs/common';
import { ChannelRegistry } from '../core/channel.registry';
import {
  AdReferral, ChannelAdapter, CommentEvent, ContactProfile, InboundAttachment, InboundEvent, OutboundFile, OutboundOptions, OutboundTarget,
} from '../core/channel.types';
import { GraphClient } from './graph.client';

/** Messenger implementation of ChannelAdapter. spec: FR-1, FR-2.6, FR-2.9, FR-2.14 */
@Injectable()
export class FacebookAdapter implements ChannelAdapter, OnModuleInit {
  readonly channel = 'MESSENGER' as const;
  constructor(private readonly graph: GraphClient, private readonly registry: ChannelRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  parseWebhook(body: any): InboundEvent[] {
    if (body?.object !== 'page' || !Array.isArray(body.entry)) return [];
    const out: InboundEvent[] = [];
    for (const entry of body.entry) {
      for (const ev of entry.messaging ?? []) {
        const pageExternalId = String(entry.id);
        const isEcho = !!ev.message?.is_echo;
        const contactExternalId = String(isEcho ? ev.recipient?.id : ev.sender?.id);
        const base = { channel: this.channel, pageExternalId, contactExternalId };
        const referral = this.referral(ev.referral ?? ev.message?.referral ?? ev.postback?.referral);

        if (ev.message) {
          out.push({
            ...base,
            kind: isEcho ? 'echo' : 'message',
            mid: ev.message.mid,
            text: ev.message.text,
            attachments: this.attachments(ev.message.attachments),
            referral,
            metadata: ev.message.metadata,
            appId: ev.message.app_id !== undefined ? String(ev.message.app_id) : undefined,
            timestamp: ev.timestamp ?? Date.now(),
          });
        } else if (ev.read) {
          out.push({ ...base, kind: 'read', watermark: ev.read.watermark });
        } else if (ev.delivery) {
          out.push({ ...base, kind: 'delivery', watermark: ev.delivery.watermark ?? Date.now() });
        } else if (ev.postback) {
          out.push({ ...base, kind: 'postback', text: ev.postback.title, referral, timestamp: ev.timestamp ?? Date.now() });
        } else if (ev.referral) {
          out.push({ ...base, kind: 'referral', referral, timestamp: ev.timestamp ?? Date.now() });
        }
      }
    }
    return out;
  }

  /** FR-1.8 — `feed` changes about comments (posts, reactions… are ignored). */
  parseComments(body: any): CommentEvent[] {
    if (body?.object !== 'page' || !Array.isArray(body.entry)) return [];
    const out: CommentEvent[] = [];
    for (const entry of body.entry) {
      for (const ch of entry.changes ?? []) {
        const v = ch?.value;
        if (ch?.field !== 'feed' || v?.item !== 'comment' || !v.comment_id) continue;
        const verb = ['add', 'edited', 'remove', 'hide', 'unhide'].includes(v.verb) ? v.verb : null;
        if (!verb) continue;
        const postId = String(v.post_id ?? v.post?.id ?? '');
        out.push({
          pageExternalId: String(entry.id), verb, commentId: String(v.comment_id), postId,
          parentId: v.parent_id && String(v.parent_id) !== postId ? String(v.parent_id) : undefined,
          fromId: v.from?.id !== undefined ? String(v.from.id) : undefined, fromName: v.from?.name,
          text: v.message, photo: v.photo,
          post: v.post ? { permalinkUrl: v.post.permalink_url, isPublished: v.post.is_published, promotionStatus: v.post.promotion_status, statusType: v.post.status_type } : undefined,
          timestamp: v.created_time ? Number(v.created_time) * (Number(v.created_time) < 1e12 ? 1000 : 1) : Date.now(),
        });
      }
    }
    return out;
  }

  private attachments(list: any[] | undefined): InboundAttachment[] {
    return (list ?? [])
      .filter((a) => a?.payload?.url && ['image', 'video', 'audio', 'file'].includes(a.type))
      .map((a) => ({ type: a.type, url: a.payload.url, name: a.payload.title }));
  }

  private referral(r: any): AdReferral | undefined {
    if (!r) return undefined;
    const ctx = r.ads_context_data ?? {};
    return {
      source: r.source, adId: r.ad_id !== undefined ? String(r.ad_id) : undefined, adTitle: ctx.ad_title, ref: r.ref,
      adImage: ctx.photo_url, adVideo: ctx.video_url, postId: ctx.post_id !== undefined ? String(ctx.post_id) : undefined,
    };
  }

  private envelope(to: OutboundTarget, opts?: OutboundOptions) {
    return {
      recipient: { id: to.contactExternalId },
      messaging_type: opts?.tag ? 'MESSAGE_TAG' : 'RESPONSE',
      ...(opts?.tag ? { tag: opts.tag } : {}),
    };
  }

  async sendText(to: OutboundTarget, text: string, opts?: OutboundOptions) {
    const res = await this.graph.request<{ message_id: string }>('POST', 'me/messages', to.pageToken, {
      ...this.envelope(to, opts),
      message: { text, ...(opts?.metadata ? { metadata: opts.metadata } : {}) },
    });
    return { mid: res.message_id };
  }

  async sendFile(to: OutboundTarget, file: OutboundFile, opts?: OutboundOptions) {
    const env = this.envelope(to, opts);
    const fd = new FormData();
    fd.append('recipient', JSON.stringify(env.recipient));
    fd.append('messaging_type', env.messaging_type);
    if (opts?.tag) fd.append('tag', opts.tag);
    fd.append('message', JSON.stringify({
      attachment: { type: file.type, payload: { is_reusable: false } },
      ...(opts?.metadata ? { metadata: opts.metadata } : {}),
    }));
    fd.append('filedata', new Blob([new Uint8Array(file.buffer)], { type: file.mime }), file.name);
    const res = await this.graph.request<{ message_id: string }>('POST', 'me/messages', to.pageToken, fd);
    return { mid: res.message_id };
  }

  async senderAction(to: OutboundTarget, action: 'typing_on' | 'typing_off' | 'mark_seen') {
    await this.graph.request('POST', 'me/messages', to.pageToken, { recipient: { id: to.contactExternalId }, sender_action: action });
  }

  /**
   * FR-2.13 — name + picture from the User Profile API. That API needs the "Business Asset User Profile Access"
   * feature (advanced access after App Review); until then the name still comes from the page's own conversation
   * list (participants), which works with pages_messaging alone — no picture there.
   */
  async getProfile(to: OutboundTarget): Promise<ContactProfile> {
    try {
      const p = await this.graph.request<{ name?: string; first_name?: string; last_name?: string; profile_pic?: string }>(
        'GET', `${to.contactExternalId}?fields=name,first_name,last_name,profile_pic`, to.pageToken);
      const name = p.name ?? [p.first_name, p.last_name].filter(Boolean).join(' ');
      if (name) return { name, avatarUrl: p.profile_pic };
    } catch { /* fall back below */ }
    return { name: await this.nameFromConversations(to) };
  }

  private async nameFromConversations(to: OutboundTarget): Promise<string | undefined> {
    const r = await this.graph.request<{ data?: { participants?: { data?: { id: string; name?: string }[] } }[] }>(
      'GET', `${to.pageExternalId}/conversations?platform=messenger&user_id=${encodeURIComponent(to.contactExternalId)}&fields=participants`, to.pageToken,
    ).catch(() => null);
    for (const c of r?.data ?? []) {
      const me = c.participants?.data?.find((x) => x.id === to.contactExternalId);
      if (me?.name) return me.name;
    }
    return undefined;
  }
}
