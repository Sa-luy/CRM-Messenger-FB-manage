import { Controller, Injectable, Logger, Post } from '@nestjs/common';
import { Roles } from '../../common/auth.decorators';
import { InjectRepository } from '@nestjs/typeorm';
import { Interval } from '@nestjs/schedule';
import { In, Repository } from 'typeorm';
import { Message, Page } from '../../database/entities';
import { GraphClient } from '../channels/facebook/graph.client';
import { InboundAttachment, InboundEvent } from '../channels/core/channel.types';
import { PagesService } from '../pages/pages.service';
import { InboundService } from './inbound.service';

const OVERLAP_MS = 2 * 60_000;
const FIRST_LOOKBACK_MS = 30 * 60_000;
/** Messages younger than this may still be in flight from our own Send API call. */
const SETTLE_MS = 20_000;

type GraphMsg = {
  id: string; created_time: string; message?: string; from?: { id: string; name?: string };
  attachments?: { data?: { mime_type?: string; name?: string; image_data?: { url?: string }; video_data?: { url?: string }; file_url?: string }[] };
};
type GraphConv = { id: string; updated_time: string; participants?: { data?: { id: string }[] }; messages?: { data?: GraphMsg[] } };

/**
 * FR-1.7 — webhooks can be missed (and replies made by Meta AI / Business Suite at night must show up too),
 * so every minute the recent conversations of each page are read back from the Graph API and any message
 * we do not have yet goes through the normal inbound path (same dedupe by message id, same routing/lead rules).
 */
@Injectable()
export class MessageSyncService {
  private readonly log = new Logger(MessageSyncService.name);
  private readonly since = new Map<string, number>();
  private running = false;

  constructor(
    @InjectRepository(Page) private readonly pagesRepo: Repository<Page>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly pages: PagesService,
    private readonly graph: GraphClient,
    private readonly inbound: InboundService,
  ) {}

  @Interval(60_000)
  async tick() {
    if (this.running || process.env.NODE_ENV === 'test' || process.env.MESSAGE_SYNC === 'off') return;
    this.running = true;
    try {
      for (const p of await this.pagesRepo.findBy({ isActive: true, channel: 'MESSENGER' })) {
        await this.syncPage(p).catch((e) => this.log.warn(`sync ${p.name}: ${e.message}`));
      }
    } finally {
      this.running = false;
    }
  }

  async syncPage(page: Page): Promise<number> {
    const started = Date.now();
    const since = this.since.get(page.id) ?? started - FIRST_LOOKBACK_MS;
    const token = await this.pages.token(page.id);
    const fields = 'updated_time,participants,messages.limit(25){id,created_time,from,message,attachments{mime_type,name,image_data,video_data,file_url}}';
    let path: string | null = `${page.externalId}/conversations?platform=messenger&limit=25&fields=${encodeURIComponent(fields)}`;
    const convs: GraphConv[] = [];
    for (let i = 0; path && i < 4; i++) {
      const r: { data: GraphConv[]; paging?: { next?: string } } = await this.graph.request('GET', path, token);
      const fresh = r.data.filter((c) => Date.parse(c.updated_time) >= since);
      convs.push(...fresh);
      if (fresh.length < r.data.length || !r.paging?.next) break;
      path = r.paging.next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '').replace(/([?&])access_token=[^&]*&?/, '$1');
    }

    const events: InboundEvent[] = [];
    for (const c of convs) {
      const customer = c.participants?.data?.find((x) => x.id !== page.externalId)?.id;
      if (!customer) continue;
      const msgs = (c.messages?.data ?? [])
        .filter((m) => { const t = Date.parse(m.created_time); return t >= since && t <= started - SETTLE_MS; })
        .reverse(); // oldest first
      if (!msgs.length) continue;
      const known = new Set((await this.messages.find({ select: { externalId: true }, where: { externalId: In(msgs.map((m) => m.id)) } })).map((m) => m.externalId));
      for (const m of msgs) {
        if (known.has(m.id)) continue;
        const fromPage = m.from?.id === page.externalId;
        events.push({
          kind: fromPage ? 'echo' : 'message', channel: 'MESSENGER', pageExternalId: page.externalId, contactExternalId: customer,
          mid: m.id, text: m.message || undefined, attachments: this.attachments(m), synced: true, timestamp: Date.parse(m.created_time),
        });
      }
    }
    events.sort((a, b) => (a as { timestamp: number }).timestamp - (b as { timestamp: number }).timestamp);
    if (events.length) {
      this.log.log(`${page.name}: ${events.length} tin nhắn bị lỡ webhook → đã đồng bộ`);
      await this.inbound.handleMany(events);
    }
    // next window starts a little before this run, minus the settle time, so nothing falls between two runs
    this.since.set(page.id, started - SETTLE_MS - OVERLAP_MS);
    return events.length;
  }

  private attachments(m: GraphMsg): InboundAttachment[] {
    const out: InboundAttachment[] = [];
    for (const a of m.attachments?.data ?? []) {
      const mime = a.mime_type ?? '';
      if (a.image_data?.url) out.push({ type: 'image', url: a.image_data.url, name: a.name });
      else if (a.video_data?.url) out.push({ type: 'video', url: a.video_data.url, name: a.name });
      else if (a.file_url) out.push({ type: mime.startsWith('audio') ? 'audio' : mime.startsWith('video') ? 'video' : 'file', url: a.file_url, name: a.name });
    }
    return out;
  }
}

@Roles('ADMIN')
@Controller('sync')
export class MessageSyncController {
  constructor(private readonly sync: MessageSyncService) {}
  /** Run the sync now (also runs by itself every minute). */
  @Post('messages') async now() {
    const before = Date.now();
    await this.sync.tick();
    return { ok: true, ms: Date.now() - before };
  }
}
