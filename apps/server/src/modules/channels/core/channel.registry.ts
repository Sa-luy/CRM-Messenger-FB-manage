import { Injectable, NotFoundException } from '@nestjs/common';
import { ChannelType } from '../../../database/entities';
import { ChannelAdapter } from './channel.types';

/** Adapters register themselves on init; services look them up by channel. spec: FR-9.1 */
@Injectable()
export class ChannelRegistry {
  private readonly adapters = new Map<ChannelType, ChannelAdapter>();
  register(adapter: ChannelAdapter) {
    this.adapters.set(adapter.channel, adapter);
  }
  get(channel: ChannelType): ChannelAdapter {
    const a = this.adapters.get(channel);
    if (!a) throw new NotFoundException(`No adapter for channel ${channel}`);
    return a;
  }
}
