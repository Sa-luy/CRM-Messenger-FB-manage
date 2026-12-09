import { Injectable, Module, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ChannelRegistry } from '../core/channel.registry';
import { ChannelAdapter, ContactProfile, InboundEvent } from '../core/channel.types';

/**
 * spec: FR-9.3 — TikTok channel. The TikTok API for Business app is waiting for approval: until the real API calls are
 * written, every send refuses with a clear message. The inbox tabs and comment views already handle TIKTOK pages.
 */
export function tiktokUnavailable(): never {
  throw new ServiceUnavailableException('TikTok chưa được kết nối API (đang chờ TikTok duyệt ứng dụng)');
}

/** FR-9.3 — public reply / hide on a TikTok comment (TikTok API not connected yet). */
export async function tiktokCommentCall(_action: 'reply' | 'hide'): Promise<{ id: string }> {
  return tiktokUnavailable();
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
