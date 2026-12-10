import { Injectable, Module, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ChannelRegistry } from '../core/channel.registry';
import { ChannelAdapter, ContactProfile, InboundEvent } from '../core/channel.types';

/**
 * spec: FR-9.3 — TikTok channel. Comments go through TikTokApi (tiktok.api.ts) and the comment sync; TikTok direct
 * messages need a separate TikTok data-security review, so a DM send refuses with a clear message.
 */
export function tiktokUnavailable(): never {
  throw new ServiceUnavailableException('Tin nhắn riêng TikTok chưa được TikTok cấp quyền — hiện chỉ trả lời được bình luận');
}

@Injectable()
export class TikTokAdapter implements ChannelAdapter, OnModuleInit {
  readonly channel = 'TIKTOK' as const;
  constructor(private readonly registry: ChannelRegistry) {}
  onModuleInit() { this.registry.register(this); }

  parseWebhook(): InboundEvent[] { return []; }
  async sendText(): Promise<{ mid: string }> { return tiktokUnavailable(); }
  async sendFile(): Promise<{ mid: string }> { return tiktokUnavailable(); }
  async senderAction() { /* TikTok has no typing / seen action we send */ }
  async getProfile(): Promise<ContactProfile> { return {}; }
}

@Module({ providers: [TikTokAdapter] })
export class TikTokModule {}
