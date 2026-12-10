import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Brackets, In, LessThan, Repository, SelectQueryBuilder } from 'typeorm';
import { Conversation, ConversationStatus, Label, Message, Note } from '../../database/entities';
import { AuthUser, isAdmin } from '../../common/auth.decorators';
import { Events } from '../../common/events';
import { SettingsService } from '../settings/settings.service';
import { LabelsService } from '../labels/labels.module';
import { serializeConversation } from './conversation.serializer';
import { fold } from '../../common/text.util';

/** Vietnamese lowercase letters with diacritics and their plain letters, for SQL translate() (Postgres). */
const VN_ACCENTED = 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ';
const VN_PLAIN = [...VN_ACCENTED].map((ch) => fold(ch)).join('');

export interface ListQuery {
  tab?: 'all' | 'messenger' | 'instagram' | 'tiktok' | 'zalo' | 'fb_comments' | 'ig_comments' | 'tt_comments' | 'telegram';
  filter?: 'unread' | 'starred' | 'ad' | 'mine' | 'queue' | 'open' | 'done' | 'archived' | 'spam';
  labelId?: string;
  assigneeId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

/** Inbox queries & conversation actions. spec: FR-2.1–2.4, FR-2.8, FR-2.12, FR-4.9 */

/** FR-1.8 — a COMMENT thread whose commenter was messaged privately: the conversation lives on in Messenger. */
const MOVED_TO_DM = "c.type = 'COMMENT' AND (c.linkedConversationId IS NOT NULL OR c.privateRepliedAt IS NOT NULL)";

@Injectable()
export class ConversationsService {
  constructor(
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    @InjectRepository(Note) private readonly notes: Repository<Note>,
    @InjectRepository(Label) private readonly labelRepo: Repository<Label>,
    private readonly labels: LabelsService,
    private readonly settings: SettingsService,
    private readonly events: EventEmitter2,
  ) {}

  canAccess(c: Conversation, u: AuthUser) {
    if (c.channel === 'TELEGRAM') return c.assigneeId === u.id; // FR-9.5 a sale's own Telegram: only them, admins included
    if (isAdmin(u)) return true;
    if (c.assigneeId === u.id) return true;
    if (c.status === 'QUEUED' && this.settings.get('routing.agentCanSeeQueue')) return true;
    return !c.assigneeId && c.contact?.lastAssigneeId === u.id;
  }

  async load(id: string) {
    const c = await this.convs.findOne({ where: { id }, relations: { contact: true, assignee: true, page: true, labels: true } });
    if (!c) throw new NotFoundException();
    return c;
  }

  async getForUser(id: string, u: AuthUser) {
    const c = await this.load(id);
    if (!this.canAccess(c, u)) throw new ForbiddenException();
    return c;
  }

  /** Mutating actions are for the assignee or an admin (or anyone on a queued conv). */
  async getForWrite(id: string, u: AuthUser) {
    const c = await this.getForUser(id, u);
    if (!isAdmin(u) && c.assigneeId && c.assigneeId !== u.id) throw new ForbiddenException();
    return c;
  }

  private visibility(qb: ReturnType<Repository<Conversation>['createQueryBuilder']>, u: AuthUser) {
    // FR-9.5 — Telegram chats belong to the sale whose account it is: nobody else lists them, admins included
    qb.andWhere("(c.channel <> 'TELEGRAM' OR c.assigneeId = :tgOwner)", { tgOwner: u.id });
    if (isAdmin(u)) return;
    qb.andWhere(new Brackets((w) => {
      w.where('c.assigneeId = :me', { me: u.id })
        .orWhere('(c.assigneeId IS NULL AND contact.lastAssigneeId = :meText)', { meText: u.id }); // own param: uuid vs varchar on Postgres
      if (this.settings.get('routing.agentCanSeeQueue')) w.orWhere("c.status = 'QUEUED'");
    }));
  }

  private tab(qb: ReturnType<Repository<Conversation>['createQueryBuilder']>, tab?: ListQuery['tab']) {
    const map: Record<string, [string, string]> = {
      messenger: ['MESSENGER', 'DM'], instagram: ['INSTAGRAM', 'DM'], fb_comments: ['MESSENGER', 'COMMENT'], ig_comments: ['INSTAGRAM', 'COMMENT'],
      tiktok: ['TIKTOK', 'DM'], tt_comments: ['TIKTOK', 'COMMENT'], zalo: ['ZALO', 'DM'], telegram: ['TELEGRAM', 'DM'],
    };
    const t = tab && map[tab];
    if (t) qb.andWhere('c.channel = :ch AND c.type = :ty', { ch: t[0], ty: t[1] });
    // FR-2.2 "Tất cả tin nhắn" = customers' private chats only: comments live in their own tabs, Telegram (FR-9.5, no customers) in its own
    else qb.andWhere("c.type = 'DM' AND c.channel <> 'TELEGRAM'");
  }

  async list(u: AuthUser, q: ListQuery) {
    const qb = this.convs.createQueryBuilder('c')
      .leftJoinAndSelect('c.contact', 'contact')
      .leftJoinAndSelect('c.assignee', 'assignee')
      .leftJoinAndSelect('c.page', 'page')
      .leftJoinAndSelect('c.labels', 'labels');
    this.visibility(qb, u);
    this.tab(qb, q.tab);

    const hidden: ConversationStatus[] = ['ARCHIVED', 'SPAM'];
    switch (q.filter) {
      case 'unread': qb.andWhere('c.unreadCount > 0'); break;
      case 'starred': qb.andWhere('c.starred = :t', { t: true }); break;
      case 'ad': qb.andWhere('c.adId IS NOT NULL'); break;
      case 'mine': qb.andWhere('c.assigneeId = :me2', { me2: u.id }); break;
      case 'queue': qb.andWhere("c.status = 'QUEUED'"); break;
      case 'open': qb.andWhere("c.status = 'OPEN'"); break;
      case 'done': qb.andWhere("c.status = 'DONE'"); break;
      case 'archived': qb.andWhere("c.status = 'ARCHIVED'"); break;
      case 'spam': qb.andWhere("c.status = 'SPAM'"); break;
    }
    if (!['archived', 'spam'].includes(q.filter ?? '')) qb.andWhere('c.status NOT IN (:...hidden)', { hidden });
    if (q.labelId) qb.innerJoin('c.labels', 'fl', 'fl.id = :labelId', { labelId: q.labelId });
    if (q.assigneeId && isAdmin(u)) qb.andWhere('c.assigneeId = :aid', { aid: q.assigneeId });
    if (q.q?.trim()) this.search(qb, q.q.trim());
    if (q.cursor) qb.andWhere('c.lastMessageAt < :cursor', { cursor: new Date(q.cursor) });
    const limit = Math.min(Number(q.limit) || 30, 100);
    const rows = await qb.orderBy('c.lastMessageAt', 'DESC').take(limit).getMany();
    return {
      items: rows.map(serializeConversation),
      nextCursor: rows.length === limit ? rows[rows.length - 1].lastMessageAt?.toISOString() : null,
    };
  }

  /**
   * FR-2.3 — search by customer name, phone or message text, ignoring case and Vietnamese diacritics
   * ("vu" finds "Vũ", "gia" finds "giá"); a number finds a phone however it was written ("0968 664 747", "0968.664.747").
   */
  private search(qb: SelectQueryBuilder<Conversation>, raw: string) {
    const pg = this.convs.manager.connection.options.type === 'postgres';
    const folded = (col: string) => (pg ? `translate(LOWER(${col}), '${VN_ACCENTED}', '${VN_PLAIN}')` : `LOWER(${col})`);
    const digitsOf = (col: string) => `regexp_replace(COALESCE(${col}, ''), '[^0-9]', '', 'g')`;
    let digits = /[a-zA-ZÀ-ỹ]/.test(raw) ? '' : raw.replace(/\D/g, '');
    if (digits.startsWith('84') && digits.length >= 11) digits = '0' + digits.slice(2);
    const byDigits = pg && digits.length >= 4;
    const sub = this.messages.createQueryBuilder('m').select('1').where('m.conversationId = c.id')
      .andWhere(new Brackets((w) => {
        w.where(`${folded('m.text')} LIKE :sq`);
        if (byDigits) w.orWhere(`${digitsOf('m.text')} LIKE :sd`);
      }));
    qb.andWhere(new Brackets((w) => {
      w.where(`${folded('contact.name')} LIKE :sq`).orWhere('contact.phone LIKE :sd').orWhere(`EXISTS (${sub.getQuery()})`);
      if (byDigits) w.orWhere(`${digitsOf('contact.phone')} LIKE :sd`);
    }), { sq: `%${pg ? fold(raw) : raw.toLowerCase()}%`, sd: `%${digits || raw}%` });
  }

  /** Unread badges per tab. spec: FR-2.2 */
  async counts(u: AuthUser) {
    const qb = this.convs.createQueryBuilder('c').leftJoin('c.contact', 'contact')
      .select('c.channel', 'channel').addSelect('c.type', 'type').addSelect(`CASE WHEN ${MOVED_TO_DM} THEN 1 ELSE 0 END`, 'moved').addSelect('COUNT(*)', 'n')
      .where('c.unreadCount > 0').andWhere("c.status NOT IN ('ARCHIVED','SPAM')");
    this.visibility(qb, u);
    const rows = await qb.groupBy('c.channel').addGroupBy('c.type').addGroupBy(`CASE WHEN ${MOVED_TO_DM} THEN 1 ELSE 0 END`)
      .getRawMany<{ channel: string; type: string; moved: string | number; n: string }>();
    const get = (ch: string, ty: string) => rows.filter((r) => r.channel === ch && r.type === ty).reduce((s, r) => s + Number(r.n), 0);
    const queue = isAdmin(u) ? await this.convs.count({ where: { status: 'QUEUED' } }) : 0; // FR-2.2 the queue size is for admins only
    return {
      all: rows.filter((r) => r.type === 'DM' && r.channel !== 'TELEGRAM').reduce((s, r) => s + Number(r.n), 0), // FR-2.2, FR-9.5 customers' chats only
      messenger: get('MESSENGER', 'DM'), instagram: get('INSTAGRAM', 'DM'),
      fb_comments: get('MESSENGER', 'COMMENT'), ig_comments: get('INSTAGRAM', 'COMMENT'),
      tiktok: get('TIKTOK', 'DM'), tt_comments: get('TIKTOK', 'COMMENT'), zalo: get('ZALO', 'DM'), telegram: get('TELEGRAM', 'DM'),
      queue,
    };
  }

  async listMessages(id: string, u: AuthUser, before?: string) {
    await this.getForUser(id, u);
    const rows = await this.messages.find({
      where: { conversationId: id, ...(before ? { createdAt: LessThan(new Date(before)) } : {}) },
      order: { createdAt: 'DESC' }, take: 50,
    });
    return rows.reverse();
  }

  private changed(id: string, previousAssigneeId?: string | null) {
    this.events.emit(Events.CONVERSATION_UPDATED, { conversationId: id, previousAssigneeId });
  }

  async markRead(id: string, u: AuthUser) {
    const c = await this.getForUser(id, u);
    if (c.unreadCount === 0) return { ok: true, changed: false };
    await this.convs.update({ id }, { unreadCount: 0 });
    this.changed(id);
    return { ok: true, changed: true };
  }

  /** FR-2.17 — the sale has seen the negative-attitude warning. */
  async negativeSeen(id: string, u: AuthUser) {
    await this.getForUser(id, u);
    await this.convs.update({ id }, { negativeSeenAt: new Date() });
    this.changed(id);
    return { ok: true };
  }

  async markUnread(id: string, u: AuthUser) {
    const c = await this.getForUser(id, u);
    if (c.unreadCount === 0) await this.convs.update({ id }, { unreadCount: 1 });
    this.changed(id);
    return { ok: true };
  }

  async star(id: string, u: AuthUser, starred: boolean) {
    await this.getForUser(id, u);
    await this.convs.update({ id }, { starred });
    this.changed(id);
    return { ok: true };
  }

  async setStatus(id: string, u: AuthUser, status: 'DONE' | 'ARCHIVED' | 'SPAM' | 'REOPEN') {
    const c = await this.getForWrite(id, u);
    if (status === 'REOPEN') {
      await this.convs.update({ id }, { closedAt: null, closedById: null, ...(c.assigneeId ? { status: 'OPEN' } : { status: 'QUEUED', queuedAt: new Date() }) });
      this.changed(id);
      return { ok: true };
    }
    await this.convs.update({ id }, {
      status, awaitingReply: false, salePending: false, unreadCount: 0,
      ...(status === 'DONE' ? { closedAt: new Date(), closedById: c.assigneeId ?? u.id } : {}),
      ...(status === 'SPAM' && c.channel !== 'TELEGRAM' ? { assigneeId: null } : {}), // FR-9.5 a Telegram group stays its owner's
    });
    this.changed(id, status === 'SPAM' ? c.assigneeId : undefined);
    this.events.emit(Events.CONVERSATION_CLOSED, { conversationId: id, assigneeId: c.assigneeId });
    return { ok: true };
  }

  async setLabels(id: string, u: AuthUser, labelIds: string[]) {
    const c = await this.getForUser(id, u);
    c.labels = labelIds.length ? await this.labelRepo.findBy({ id: In(labelIds) }) : [];
    await this.convs.save(c);
    this.changed(id);
    return c.labels;
  }

  async addLabelByName(conversationId: string, name: string) {
    const label = await this.labels.byName(name);
    if (!label) return;
    const c = await this.convs.findOne({ where: { id: conversationId }, relations: { labels: true } });
    if (!c || c.labels.some((l) => l.id === label.id)) return;
    c.labels.push(label);
    await this.convs.save(c);
    this.changed(conversationId);
  }

  async listNotes(id: string, u: AuthUser) {
    await this.getForUser(id, u);
    return this.notes.find({ where: { conversationId: id }, order: { createdAt: 'ASC' } });
  }

  async addNote(id: string, u: AuthUser, text: string) {
    await this.getForUser(id, u);
    return this.notes.save(this.notes.create({ conversationId: id, authorId: u.id, authorName: u.name, text }));
  }
}
