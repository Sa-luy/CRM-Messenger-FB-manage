import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Between, FindOptionsWhere, MoreThan, Repository } from 'typeorm';
import { Contact, Conversation, Lead, LeadExtraction, LeadSource, Message } from '../../database/entities';
import { AuthUser } from '../../common/auth.decorators';
import { Events } from '../../common/events';
import { addSystemMessage } from '../../database/system-message';
import { AuditService } from '../audit/audit.service';
import { ConversationsService } from '../conversations/conversations.service';
import { SYSTEM_LABELS } from '../labels/labels.module';
import { normalizeVnPhone } from './extractors/phone.extractor';

export interface LeadInput {
  conversationId?: string; name?: string; phone: string; address?: string; need?: string; note?: string;
}
export interface LeadQuery { status?: string; source?: string; ownerId?: string; from?: string; to?: string; q?: string }

/** spec: FR-5.5–5.9 */
@Injectable()
export class LeadsService {
  constructor(
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(LeadExtraction) private readonly extractions: Repository<LeadExtraction>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly conversations: ConversationsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
  ) {}

  /** Create or (dedup by phone within LEAD_DEDUP_DAYS) update. spec: FR-5.7 */
  async upsert(input: LeadInput, source: LeadSource, actor: AuthUser | null) {
    const phone = normalizeVnPhone(input.phone);
    if (!phone) throw new BadRequestException('Số điện thoại không hợp lệ');
    const conv = input.conversationId
      ? await this.convs.findOne({ where: { id: input.conversationId }, relations: { contact: true } })
      : null;
    const days = this.config.get<number>('leadApi.dedupDays') ?? 30;
    const existing = await this.leads.findOne({
      where: { phone, createdAt: MoreThan(new Date(Date.now() - days * 86400_000)) }, order: { createdAt: 'DESC' },
    });

    let lead: Lead;
    if (existing) {
      lead = existing;
      lead.name = input.name || lead.name;
      lead.address = input.address || lead.address;
      lead.need = input.need || lead.need;
      lead.note = input.note || lead.note;
      lead.conversationId = lead.conversationId ?? conv?.id ?? null;
      if (source === 'MANUAL') Object.assign(lead, { pushStatus: 'PENDING', pushAttempts: 0, nextAttemptAt: new Date(), lastError: null });
    } else {
      lead = this.leads.create({
        conversationId: conv?.id ?? null, contactId: conv?.contactId ?? null, pageId: conv?.pageId ?? null,
        name: input.name || conv?.contact?.name || '', phone, address: input.address || null, need: input.need || null,
        note: input.note || null, source, createdById: actor?.id ?? null, ownerId: conv?.assigneeId ?? actor?.id ?? null,
        pushStatus: 'PENDING', nextAttemptAt: new Date(),
      });
    }
    lead = await this.leads.save(lead);

    if (conv) {
      await this.contacts.update({ id: conv.contactId }, { phone, ...(lead.address ? { address: lead.address } : {}) });
      await this.conversations.addLabelByName(conv.id, SYSTEM_LABELS.QUALIFIED);
      if (!existing) {
        const who = source === 'AUTO' ? 'Hệ thống' : actor?.name ?? 'Nhân viên';
        await addSystemMessage(this.messages, this.events, conv.id, `${who} đã ghi nhận khách hàng tiềm năng (${phone})`);
      }
    }
    await this.audit.log(actor?.id ?? null, existing ? 'lead.update' : 'lead.create', 'lead', lead.id, { source, phone });
    this.events.emit(Events.LEAD_CHANGED, { leadId: lead.id, conversationId: lead.conversationId });
    return lead;
  }

  async update(id: string, patch: Partial<LeadInput>, actor: AuthUser) {
    const lead = await this.get(id, actor);
    if (patch.phone) {
      const p = normalizeVnPhone(patch.phone);
      if (!p) throw new BadRequestException('Số điện thoại không hợp lệ');
      lead.phone = p;
    }
    for (const k of ['name', 'address', 'need', 'note'] as const) if (patch[k] !== undefined) lead[k] = patch[k] as string;
    await this.leads.save(lead);
    await this.audit.log(actor.id, 'lead.edit', 'lead', id, patch);
    this.events.emit(Events.LEAD_CHANGED, { leadId: id, conversationId: lead.conversationId });
    return lead;
  }

  async get(id: string, actor: AuthUser) {
    const lead = await this.leads.findOneBy({ id });
    if (!lead) throw new NotFoundException();
    if (actor.role !== 'ADMIN' && lead.ownerId !== actor.id && lead.createdById !== actor.id) throw new ForbiddenException();
    return lead;
  }

  async requeuePush(id: string, actor: AuthUser) {
    const lead = await this.get(id, actor);
    await this.leads.update({ id }, {
      ...(lead.pushStatus === 'FAILED' ? { pushStatus: 'PENDING' as const, pushAttempts: 0, nextAttemptAt: new Date(), lastError: null } : {}),
      ...(lead.sheetStatus === 'FAILED' ? { sheetStatus: 'PENDING' as const, sheetAttempts: 0, sheetNextAt: new Date(), sheetError: null } : {}),
    });
    await this.audit.log(actor.id, 'lead.repush', 'lead', id);
    this.events.emit(Events.LEAD_CHANGED, { leadId: id, conversationId: lead.conversationId });
    return { ok: true };
  }

  /** Admin: this phone is already in the CRM (added there by hand / another tool) — stop waiting and never send it. */
  async markInCrm(id: string, actor: AuthUser) {
    const lead = await this.get(id, actor);
    if (lead.pushStatus === 'SENT') return { ok: true };
    await this.leads.update({ id }, { pushStatus: 'SKIPPED', crmSentAt: lead.crmSentAt ?? new Date(), nextAttemptAt: null,
      lastError: 'Đánh dấu thủ công: số điện thoại đã có trên CRM — không gửi.' });
    await this.audit.log(actor.id, 'lead.in_crm', 'lead', id);
    this.events.emit(Events.LEAD_CHANGED, { leadId: id, conversationId: lead.conversationId });
    return { ok: true };
  }

  async list(actor: AuthUser, q: LeadQuery) {
    const qb = this.leads.createQueryBuilder('l').orderBy('l.createdAt', 'DESC').take(500);
    if (actor.role !== 'ADMIN') qb.andWhere('(l.ownerId = :me OR l.createdById = :me)', { me: actor.id });
    else if (q.ownerId) qb.andWhere('l.ownerId = :o', { o: q.ownerId });
    if (q.status) qb.andWhere('l.pushStatus = :s', { s: q.status });
    if (q.source) qb.andWhere('l.source = :src', { src: q.source });
    if (q.from) qb.andWhere('l.createdAt >= :from', { from: new Date(q.from) });
    if (q.to) qb.andWhere('l.createdAt <= :to', { to: new Date(q.to + 'T23:59:59') });
    if (q.q) qb.andWhere('(LOWER(l.name) LIKE :q OR l.phone LIKE :q OR LOWER(l.address) LIKE :q)', { q: `%${q.q.toLowerCase()}%` });
    return qb.getMany();
  }

  async csv(actor: AuthUser, q: LeadQuery) {
    const rows = await this.list(actor, q);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['created_at', 'name', 'phone', 'address', 'need', 'note', 'source', 'push_status', 'conversation_id'];
    const lines = rows.map((l) => [l.createdAt.toISOString(), l.name, l.phone, l.address, l.need, l.note, l.source, l.pushStatus, l.conversationId].map(esc).join(','));
    return '﻿' + [head.join(','), ...lines].join('\r\n');
  }

  async forConversation(conversationId: string, actor: AuthUser) {
    await this.conversations.getForUser(conversationId, actor);
    const [extraction, leads] = await Promise.all([
      this.extractions.findOneBy({ conversationId }),
      this.leads.find({ where: { conversationId }, order: { createdAt: 'DESC' } }),
    ]);
    return { extraction, leads };
  }

  countByOwner(from: Date, to: Date) {
    return this.leads.createQueryBuilder('l').select('l.ownerId', 'ownerId').addSelect('COUNT(*)', 'n')
      .where({ createdAt: Between(from, to) } as FindOptionsWhere<Lead>).groupBy('l.ownerId').getRawMany<{ ownerId: string; n: string }>();
  }
}
