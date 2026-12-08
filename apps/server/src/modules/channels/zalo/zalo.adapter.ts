import { Injectable, OnModuleInit } from '@nestjs/common';
import { ChannelRegistry } from '../core/channel.registry';
import { ChannelAdapter, ContactProfile, InboundEvent, OutboundFile, OutboundOptions, OutboundTarget } from '../core/channel.types';
import { ZaloBridgeClient, zaloUid, ZALO_PREFIX } from './zalo-bridge.client';

/** What apps/zalo-bridge posts to /api/channels/zalo/events. */
export type BridgeEvent =
  | {
      type: 'message'; accountUid: string; threadId: string; isSelf: boolean; msgId: string; ts: number;
      senderName: string | null; text: string | null; attachments: { type: 'image' | 'video' | 'audio' | 'file'; url: string; name?: string }[];
      /** our own message (server message id) when this is the echo of a reply sent from the inbox */
      ref?: string;
    }
  | { type: 'status'; accountUid: string; name: string; avatar: string | null; connected: boolean; reason: string | null };

/** spec: FR-9.4 — Zalo cá nhân through the bridge. No reply window, no read receipts sent. */
@Injectable()
export class ZaloAdapter implements ChannelAdapter, OnModuleInit {
  readonly channel = 'ZALO' as const;
  constructor(private readonly bridge: ZaloBridgeClient, private readonly registry: ChannelRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  parseWebhook(body: unknown): InboundEvent[] {
    const e = body as BridgeEvent;
    if (e?.type !== 'message' || !e.accountUid || !e.threadId || !e.msgId) return [];
    return [{
      kind: e.isSelf ? 'echo' : 'message', channel: this.channel,
      pageExternalId: `${ZALO_PREFIX}${e.accountUid}`, contactExternalId: String(e.threadId),
      mid: `${ZALO_PREFIX}${e.msgId}`, text: e.text ?? undefined, attachments: e.attachments ?? [],
      metadata: e.ref, timestamp: e.ts || Date.now(),
    }];
  }

  async sendText(to: OutboundTarget, text: string, opts?: OutboundOptions) {
    const r = await this.bridge.send(zaloUid(to.pageExternalId), { threadId: to.contactExternalId, ref: opts?.metadata, text });
    return { mid: `${ZALO_PREFIX}${r.msgId ?? `ref:${opts?.metadata ?? Date.now()}`}` };
  }

  async sendFile(to: OutboundTarget, file: OutboundFile, opts?: OutboundOptions) {
    const r = await this.bridge.send(zaloUid(to.pageExternalId), {
      threadId: to.contactExternalId, ref: opts?.metadata,
      file: { base64: file.buffer.toString('base64'), name: file.name, mime: file.mime, type: file.type },
    });
    return { mid: `${ZALO_PREFIX}${r.msgId ?? `ref:${opts?.metadata ?? Date.now()}`}` };
  }

  async senderAction(to: OutboundTarget, action: 'typing_on' | 'typing_off' | 'mark_seen') {
    // "seen" is not sent: the sale reads on the inbox, the customer's phone should not change because of it
    if (action === 'typing_on') await this.bridge.typing(zaloUid(to.pageExternalId), to.contactExternalId).catch(() => undefined);
  }

  async getProfile(to: OutboundTarget): Promise<ContactProfile> {
    const p = await this.bridge.profile(zaloUid(to.pageExternalId), to.contactExternalId);
    return { name: p.name ?? undefined, avatarUrl: p.avatar ?? undefined };
  }
}
