import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { promises as fs } from 'fs';
import { DataSource, In } from 'typeorm';
import { AuthUser, isAdmin } from '../../common/auth.decorators';
import { Events } from '../../common/events';
import { Alert, Contact, Conversation, Lead, LeadExtraction, Message, Note } from '../../database/entities';
import { AuditService } from '../audit/audit.service';
import { MediaService } from '../media/media.service';

/**
 * spec: FR-2.18 — a customer's request to delete their data (privacy policy §5, Meta data-deletion rule).
 * Starting from one conversation it erases the customer everywhere in this inbox: the contact, every conversation of
 * that contact, the comment threads / Messenger chat linked to them (and those contacts), messages and their stored
 * media, notes, lead extraction, leads and alerts. Leads already pushed to the CRM / Google Sheet stay there (reported
 * back so the admin can remove them by hand). The audit log keeps only counts, never the customer's data.
 */
@Injectable()
export class EraseService {
  private readonly log = new Logger(EraseService.name);
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  async eraseCustomer(conversationId: string, actor: AuthUser) {
    if (!isAdmin(actor)) throw new ForbiddenException('Chỉ admin được xoá dữ liệu khách');
    const start = await this.ds.getRepository(Conversation).findOneBy({ id: conversationId });
    if (!start) throw new NotFoundException();

    const convRepo = this.ds.getRepository(Conversation);
    // close over contact ↔ conversation ↔ linkedConversation until nothing new turns up (comment c:<id> + PSID chat)
    const contactIds = new Set<string>([start.contactId]);
    const convIds = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const before = contactIds.size + convIds.size;
      const rows = await convRepo.find({
        where: [{ contactId: In([...contactIds]) }, ...(convIds.size ? [{ id: In([...convIds]) }, { linkedConversationId: In([...convIds]) }] : [])],
        select: { id: true, contactId: true, linkedConversationId: true },
      });
      for (const r of rows) {
        convIds.add(r.id);
        contactIds.add(r.contactId);
        if (r.linkedConversationId) convIds.add(r.linkedConversationId);
      }
      if (contactIds.size + convIds.size === before) break;
    }
    const convList = [...convIds];
    const contactList = [...contactIds];

    const files: string[] = [];
    const counts = await this.ds.transaction(async (m) => {
      const messages = convList.length ? await m.find(Message, { where: { conversationId: In(convList) }, select: { id: true, attachments: true } }) : [];
      for (const msg of messages) for (const a of msg.attachments ?? []) if (a.url?.startsWith('/api/media/')) files.push(a.url);
      const contacts = await m.find(Contact, { where: { id: In(contactList) }, select: { id: true, avatarUrl: true } });
      for (const c of contacts) if (c.avatarUrl?.startsWith('/api/media/')) files.push(c.avatarUrl);

      const leadWhere = [{ contactId: In(contactList) }, ...(convList.length ? [{ conversationId: In(convList) }] : [])];
      const leads = await m.find(Lead, { where: leadWhere, select: { id: true, pushStatus: true, sheetStatus: true } });
      const leadsSent = leads.filter((l) => l.pushStatus === 'SENT' || l.sheetStatus === 'SENT').length;

      if (convList.length) {
        await m.delete(Message, { conversationId: In(convList) });
        await m.delete(Note, { conversationId: In(convList) });
        await m.delete(LeadExtraction, { conversationId: In(convList) });
        await m.delete(Alert, { conversationId: In(convList) });
      }
      if (leads.length) await m.delete(Lead, { id: In(leads.map((l) => l.id)) });
      if (convList.length) {
        // labels live in a join table: clear it through the relation so SQLite and Postgres both work
        for (const id of convList) {
          const labels = await m.createQueryBuilder().relation(Conversation, 'labels').of(id).loadMany();
          if (labels.length) await m.createQueryBuilder().relation(Conversation, 'labels').of(id).remove(labels);
        }
        await m.delete(Conversation, { id: In(convList) });
      }
      await m.delete(Contact, { id: In(contactList) });
      return { contacts: contacts.length, conversations: convList.length, messages: messages.length, leads: leads.length, leadsSent };
    });

    // files after the commit: a failed transaction must not leave chats pointing at deleted pictures
    let filesDeleted = 0;
    for (const url of new Set(files)) {
      try { await fs.unlink(this.media.resolve(url.replace(/^\/api\/media\//, ''))); filesDeleted++; } catch { /* already gone */ }
    }

    await this.audit.log(actor.id, 'contact.erase', 'conversation', conversationId, { ...counts, files: filesDeleted });
    this.events.emit(Events.CONVERSATION_ERASED, { conversationIds: convList });
    this.log.log(`customer erased by ${actor.id}: ${JSON.stringify({ ...counts, files: filesDeleted })}`);
    return { ...counts, files: filesDeleted };
  }
}
