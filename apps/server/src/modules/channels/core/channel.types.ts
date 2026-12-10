// spec: FR-9.1 — channel-agnostic inbound/outbound contracts
import { ChannelType } from '../../../database/entities';

export interface InboundAttachment { type: 'image' | 'video' | 'audio' | 'file'; url: string; name?: string }

export type InboundEvent =
  | {
      kind: 'message' | 'echo';
      channel: ChannelType;
      pageExternalId: string;
      contactExternalId: string;
      mid: string;
      text?: string;
      attachments: InboundAttachment[];
      referral?: AdReferral;
      /** For echoes of messages we sent ourselves (Send API `metadata`). */
      metadata?: string;
      /** Echoes: the app that sent it (Meta Business Suite, Meta AI, another tool…). */
      appId?: string;
      /** Fetched by the periodic sync instead of a webhook — `timestamp` is the real send time. */
      synced?: boolean;
      timestamp: number;
    }
  | { kind: 'read' | 'delivery'; channel: ChannelType; pageExternalId: string; contactExternalId: string; watermark: number }
  | { kind: 'referral' | 'postback'; channel: ChannelType; pageExternalId: string; contactExternalId: string; text?: string; referral?: AdReferral; timestamp: number };

export interface AdReferral {
  source?: string; adId?: string; adTitle?: string; ref?: string;
  /** Click-to-Messenger ads: `ads_context_data` (image / video of the ad, the post behind it). */
  adImage?: string; adVideo?: string; postId?: string;
}

/** FR-1.8 — a comment on one of the page's posts (webhook field `feed`, or the periodic comment sync). */
export interface CommentEvent {
  pageExternalId: string;
  verb: 'add' | 'edited' | 'remove' | 'hide' | 'unhide';
  commentId: string;
  postId: string;
  /** set when this is an answer inside a thread (not a top-level comment) */
  parentId?: string;
  fromId?: string;
  fromName?: string;
  /** FR-9.3 — picture of the commenter when the channel gives it with the comment (TikTok; temporary URL) */
  fromAvatar?: string;
  text?: string;
  photo?: string;
  /** what the channel tells about the post (permalink, promotion…); TikTok also gives the caption and thumbnail */
  post?: { permalinkUrl?: string; isPublished?: boolean; promotionStatus?: string; statusType?: string; text?: string; image?: string };
  synced?: boolean;
  timestamp: number;
}

export interface OutboundTarget { pageExternalId: string; pageToken: string; contactExternalId: string }
export interface OutboundOptions { tag?: 'HUMAN_AGENT'; metadata?: string }
export interface OutboundFile { buffer: Buffer; mime: string; name: string; type: 'image' | 'video' | 'audio' | 'file' }

export interface ContactProfile { name?: string; avatarUrl?: string }

export interface ChannelAdapter {
  readonly channel: ChannelType;
  parseWebhook(body: unknown): InboundEvent[];
  sendText(to: OutboundTarget, text: string, opts?: OutboundOptions): Promise<{ mid: string }>;
  sendFile(to: OutboundTarget, file: OutboundFile, opts?: OutboundOptions): Promise<{ mid: string }>;
  senderAction(to: OutboundTarget, action: 'typing_on' | 'typing_off' | 'mark_seen'): Promise<void>;
  getProfile(to: OutboundTarget): Promise<ContactProfile>;
}
