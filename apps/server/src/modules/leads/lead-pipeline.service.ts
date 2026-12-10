import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { Conversation, Lead, LeadExtraction, Message } from '../../database/entities';
import { Events, MessageReceivedEvent } from '../../common/events';
import { SettingsService } from '../settings/settings.service';
import { ExtractedFields, LEAD_EXTRACTORS, LeadExtractor } from './extractors/lead-extractor';
import { LeadsService } from './leads.service';
import { needScore } from './extractors/need.extractor';

/** message.received → extract → accumulate → auto lead. spec: FR-5.1, FR-5.5, design §4.5 */
@Injectable()
export class LeadPipelineService {
  private readonly log = new Logger(LeadPipelineService.name);
  constructor(
    @Inject(LEAD_EXTRACTORS) private readonly extractors: LeadExtractor[],
    @InjectRepository(LeadExtraction) private readonly extractions: Repository<LeadExtraction>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Lead) private readonly leadRepo: Repository<Lead>,
    private readonly leads: LeadsService,
    private readonly settings: SettingsService,
    private readonly events: EventEmitter2,
  ) {}

  @OnEvent(Events.MESSAGE_RECEIVED, { async: true })
  async onMessage(e: MessageReceivedEvent) {
    try {
      const msg = await this.messages.findOneBy({ id: e.messageId });
      if (msg?.text) await this.process(e.conversationId, msg.text);
    } catch (err) {
      this.log.error(err?.stack ?? err);
    }
  }

  /** FR-1.8 — a phone / address left in a comment counts too (often hidden right after). */
  @OnEvent(Events.COMMENT_RECEIVED, { async: true })
  async onComment(e: { conversationId: string; messageId: string }) {
    return this.onMessage({ ...e, isNewConversation: false });
  }

  async extract(text: string): Promise<ExtractedFields> {
    const ctx = { needKeywords: this.settings.get('leads.needKeywords') };
    const result: ExtractedFields = {};
    for (const x of this.extractors) Object.assign(result, Object.fromEntries(
      Object.entries(await x.extract(text, ctx)).filter(([, v]) => v),
    ));
    return result;
  }

  async process(conversationId: string, text: string) {
    // FR-9.5 — Telegram chats have no customers: no lead, nothing pushed to the CRM
    if ((await this.convs.findOne({ where: { id: conversationId }, select: { id: true, channel: true } }))?.channel === 'TELEGRAM') return;
    const found = await this.extract(text);
    let ex = (await this.extractions.findOneBy({ conversationId })) ?? this.extractions.create({ conversationId });
    let changed = false;
    const firstPhone = !!found.phone && !ex.phone;
    if (found.phone && found.phone !== ex.phone) { ex.phone = found.phone; changed = true; } // latest phone wins
    if (found.address && found.address !== ex.address) { ex.address = found.address; changed = true; } // province: latest wins
    if (found.addressDetail && (!ex.addressDetail || found.addressDetail.length > ex.addressDetail.length)) { ex.addressDetail = found.addressDetail; changed = true; }
    // need: keep the most specific one ("mua pin lưu trữ 10kWh" beats "cần tư vấn")
    const kw = this.settings.get('leads.needKeywords');
    if (found.need && found.need !== ex.need && (!ex.need || needScore(found.need, kw) > needScore(ex.need, kw))) { ex.need = found.need; changed = true; }

    const conv = await this.convs.findOneBy({ id: conversationId });
    if (firstPhone) { ex.phoneAt = new Date(); ex.phoneAgentId = conv?.assigneeId ?? null; }
    if (!ex.need && conv?.adTitle && (ex.phone || ex.address || ex.addressDetail)) { ex.need = `Quan tâm quảng cáo: ${conv.adTitle}`; changed = true; }
    if (!changed) return;
    ex = await this.extractions.save(ex);
    this.events.emit(Events.LEAD_EXTRACTION_UPDATED, { conversationId });

    const note = ex.addressDetail ? `Địa chỉ chi tiết: ${ex.addressDetail}` : undefined;
    const auto = await this.leadRepo.findOneBy({ conversationId, source: 'AUTO' });
    if (auto) { // keep the auto lead in step with later messages (province / detail given after the lead was made)
      const patch: Partial<Lead> = {};
      if (ex.address && auto.address !== ex.address) patch.address = ex.address;
      if (ex.need && auto.need !== ex.need) patch.need = ex.need;
      if (note && !(auto.note ?? '').includes(ex.addressDetail!)) patch.note = auto.note && !auto.note.startsWith('Địa chỉ chi tiết:') ? [auto.note, note].join('\n') : note;
      if (Object.keys(patch).length) await this.leadRepo.update({ id: auto.id }, patch);
      return;
    }
    if (!this.settings.get('leads.autoCreate') || !(ex.phone && (ex.address || ex.addressDetail) && ex.need)) return;
    await this.leads.upsert({ conversationId, phone: ex.phone, address: ex.address ?? undefined, need: ex.need, note }, 'AUTO', null);
    this.log.log(`auto lead for conversation ${conversationId}`);
  }
}
