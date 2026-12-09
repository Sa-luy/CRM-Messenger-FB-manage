import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { In, Repository } from 'typeorm';
import { Alert, Contact, Conversation, Lead, LeadExtraction, Message, Note, Page, User } from '../../../database/entities';
import { AuthUser, isAdmin } from '../../../common/auth.decorators';
import { encrypt } from '../../../common/crypto.util';
import { Events } from '../../../common/events';
import { InboundService } from '../../conversations/inbound.service';
import { MediaService } from '../../media/media.service';
import { AuditService } from '../../audit/audit.service';
import { ZaloAdapter, BridgeEvent } from './zalo.adapter';
import { BridgeAccount, ZaloBridgeClient, zaloUid, ZALO_PREFIX } from './zalo-bridge.client';

export interface ZaloAccountView {
  id: string; uid: string; name: string; pictureUrl: string | null; ownerUserId: string | null; ownerName: string | null;
  connected: boolean; note: string | null; changedAt: Date | null;
}

/**
 * spec: FR-9.4 — personal Zalo accounts. Each is a Page (channel ZALO, externalId "zalo:<uid>") linked by scanning a
 * QR code (Zalo Web login). Two kinds: a company number linked by an admin (Admin → Fanpage & Zalo) with no owner,
 * whose chats are routed to the sales like Messenger; and a sale's own number (Hồ sơ, or pinned by an admin), whose
 * chats always go to that sale (ownerUserId). When the session drops (Zalo Web opened elsewhere, logged out) the admins (and owner) get an alert.
 */
@Injectable()
export class ZaloService {
  private readonly log = new Logger(ZaloService.name);
  /** QR login id → who asked and for which sale */
  private readonly logins = new Map<string, { actorId: string; ownerUserId: string | null; at: number }>();
  private bridgeDown = false;

  constructor(
    @InjectRepository(Page) private readonly pages: Repository<Page>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly bridge: ZaloBridgeClient,
    private readonly adapter: ZaloAdapter,
    private readonly inbound: InboundService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
  ) {}

  // ---------- from the bridge ----------

  async onBridgeEvent(e: BridgeEvent) {
    if (e?.type === 'message') {
      // a sale's own message from the phone, or the echo of an inbox reply: same path as Messenger echoes
      return this.inbound.handleMany(this.adapter.parseWebhook(e));
    }
    if (e?.type === 'status') return this.setStatus(e.accountUid, e.connected, e.reason, e.name);
  }

  private async setStatus(uid: string, connected: boolean, note: string | null, name?: string) {
    const page = await this.pages.findOneBy({ externalId: `${ZALO_PREFIX}${uid}`, isActive: true });
    if (!page) return;
    const was = page.linkConnected;
    if (was === connected && page.linkNote === note) return;
    await this.pages.update({ id: page.id }, {
      linkConnected: connected, linkNote: connected ? null : note, linkChangedAt: new Date(), ...(name ? { name } : {}),
    });
    this.log.log(`Zalo ${page.name}: ${connected ? 'connected' : `disconnected (${note})`}`);
    // alert only when a working session drops, not on every retry
    if (was !== false || connected) {
      this.events.emit(Events.ZALO_STATUS, { pageId: page.id, name: page.name, ownerUserId: page.ownerUserId, connected, note });
    }
  }

  /** The bridge may have restarted or missed an event: re-read every account's state once a minute. */
  @Interval(60_000)
  async refresh() {
    const pages = await this.pages.findBy({ channel: 'ZALO', isActive: true });
    if (!pages.length) return;
    let accounts: BridgeAccount[];
    try {
      accounts = await this.bridge.accounts();
      this.bridgeDown = false;
    } catch {
      if (!this.bridgeDown) this.log.warn('Zalo bridge unreachable');
      this.bridgeDown = true;
      for (const p of pages) await this.setStatus(zaloUid(p.externalId), false, 'Dịch vụ Zalo không chạy — báo quản trị kiểm tra máy chủ');
      return;
    }
    for (const p of pages) {
      const a = accounts.find((x) => x.uid === zaloUid(p.externalId));
      await this.setStatus(zaloUid(p.externalId), !!a?.connected, a ? a.reason : 'Chưa đăng nhập trên dịch vụ Zalo — quét lại mã QR');
    }
  }

  // ---------- accounts (UI) ----------

  async list(u: AuthUser): Promise<ZaloAccountView[]> {
    const rows = await this.pages.find({
      where: { channel: 'ZALO', isActive: true, ...(isAdmin(u) ? {} : { ownerUserId: u.id }) }, order: { createdAt: 'ASC' },
    });
    const owners = await this.users.findBy({ id: In(rows.map((r) => r.ownerUserId).filter((x): x is string => !!x)) });
    return rows.map((p) => ({
      id: p.id, uid: zaloUid(p.externalId), name: p.name, pictureUrl: p.pictureUrl, ownerUserId: p.ownerUserId,
      ownerName: owners.find((o) => o.id === p.ownerUserId)?.name ?? null,
      connected: !!p.linkConnected, note: p.linkNote, changedAt: p.linkChangedAt,
    }));
  }

  /**
   * A sale links their own Zalo (chats stay theirs). An admin links a company number: no owner = its chats are shared
   * out to the sales by routing, or pinned to the sale they pick.
   */
  async startLogin(u: AuthUser, ownerUserId?: string | null) {
    const owner = isAdmin(u) ? ownerUserId || null : u.id;
    if (owner && !(await this.users.findOneBy({ id: owner, isActive: true }))) throw new BadRequestException('Nhân viên không hợp lệ');
    const { id } = await this.bridge.startLogin();
    this.logins.set(id, { actorId: u.id, ownerUserId: owner, at: Date.now() });
    for (const [k, v] of this.logins) if (Date.now() - v.at > 15 * 60_000) this.logins.delete(k);
    return { id };
  }

  async pollLogin(u: AuthUser, id: string) {
    const req = this.logins.get(id);
    if (!req || (req.actorId !== u.id && !isAdmin(u))) throw new NotFoundException('Phiên quét mã đã hết hạn');
    const l = await this.bridge.login(id);
    if (l.state !== 'done' || !l.uid) return { state: l.state, qr: l.qr ?? null, name: l.name ?? null, error: l.error ?? null };
    this.logins.delete(id);
    const page = await this.saveAccount(u, req.ownerUserId, l.uid, l.name ?? l.uid, l.avatar ?? null);
    return { state: 'done' as const, qr: null, name: page.name, error: null, accountId: page.id };
  }

  private async saveAccount(u: AuthUser, ownerUserId: string | null, uid: string, name: string, avatar: string | null) {
    const externalId = `${ZALO_PREFIX}${uid}`;
    const existing = await this.pages.findOneBy({ externalId });
    if (existing?.isActive && existing.ownerUserId !== ownerUserId && !isAdmin(u)) {
      throw new ForbiddenException('Số Zalo này đã được gắn trong hệ thống — nhờ quản trị chuyển');
    }
    if (existing && existing.channel !== 'ZALO') throw new BadRequestException('Trùng mã tài khoản');
    const picture = avatar ? await this.media.ingestRemote(avatar, 'image', 'zalo-avatar.jpg').then((m) => m.url).catch(() => null) : null;
    const key = this.config.get<string>('encryptionKey') ?? '';
    const saved = await this.pages.save(this.pages.create({
      ...(existing ?? {}), channel: 'ZALO', externalId, name, pictureUrl: picture ?? existing?.pictureUrl ?? null,
      // the session lives in the bridge; the column is required, so it holds a marker
      accessTokenEnc: existing?.accessTokenEnc ?? encrypt('zalo-bridge', key),
      isActive: true, ownerUserId, linkConnected: true, linkNote: null, linkChangedAt: new Date(),
    }));
    await this.audit.log(u.id, 'zalo.connect', 'page', saved.id, { uid, name, ownerUserId });
    return saved;
  }

  private async own(u: AuthUser, id: string) {
    const p = await this.pages.findOneBy({ id, channel: 'ZALO' });
    if (!p) throw new NotFoundException();
    if (!isAdmin(u) && p.ownerUserId !== u.id) throw new ForbiddenException();
    return p;
  }

  async reconnect(u: AuthUser, id: string) {
    const p = await this.own(u, id);
    const a = await this.bridge.reconnect(zaloUid(p.externalId));
    await this.setStatus(a.uid, true, null);
    return { ok: true };
  }

  async remove(u: AuthUser, id: string) {
    const p = await this.own(u, id);
    await this.bridge.remove(zaloUid(p.externalId)).catch((e) => this.log.warn(`bridge remove: ${e.message}`));
    await this.pages.update({ id }, { isActive: false, linkConnected: false, linkNote: 'Đã ngắt kết nối', linkChangedAt: new Date() });
    await this.audit.log(u.id, 'zalo.disconnect', 'page', id);
    return { ok: true };
  }

  /**
   * FR-9.4 — a company SIM was lost: the new number (already scanned) takes over the old one. Every customer and chat of
   * the old number moves to the new one, so the history stays; a customer who already wrote to the new number gets their
   * new messages merged into their old chat. The new number keeps the old one's mode (shared / one sale); the old number
   * is disconnected.
   */
  async replace(u: AuthUser, oldId: string, newId: string) {
    if (!isAdmin(u)) throw new ForbiddenException();
    if (!newId || oldId === newId) throw new BadRequestException('Chọn số Zalo mới');
    const from = await this.own(u, oldId);
    const to = await this.pages.findOneBy({ id: newId, channel: 'ZALO', isActive: true });
    if (!to) throw new BadRequestException('Số Zalo mới chưa được kết nối');
    const moved = { customers: 0, merged: 0 };
    await this.pages.manager.transaction(async (m) => {
      for (const old of await m.findBy(Contact, { pageId: from.id })) {
        const dup = await m.findOneBy(Contact, { pageId: to.id, externalId: old.externalId });
        if (dup) {
          // the customer already wrote to the new number: their new chat joins the old one
          const keep = await m.findOne(Conversation, { where: { contactId: old.id, type: 'DM' }, order: { createdAt: 'DESC' } });
          for (const c of await m.findBy(Conversation, { contactId: dup.id })) {
            if (keep) {
              await m.update(Message, { conversationId: c.id }, { conversationId: keep.id });
              await m.update(Note, { conversationId: c.id }, { conversationId: keep.id });
              await m.update(Alert, { conversationId: c.id }, { conversationId: keep.id });
              await m.update(Lead, { conversationId: c.id }, { conversationId: keep.id });
              if (await m.existsBy(LeadExtraction, { conversationId: keep.id })) await m.delete(LeadExtraction, { conversationId: c.id });
              else await m.update(LeadExtraction, { conversationId: c.id }, { conversationId: keep.id });
              const newer = (c.lastMessageAt?.getTime() ?? 0) > (keep.lastMessageAt?.getTime() ?? 0);
              await m.update(Conversation, { id: keep.id }, {
                unreadCount: keep.unreadCount + c.unreadCount, awaitingReply: keep.awaitingReply || c.awaitingReply,
                ...(newer ? { lastMessageAt: c.lastMessageAt, lastMessagePreview: c.lastMessagePreview, lastMessageFromPage: c.lastMessageFromPage,
                  lastCustomerMessageAt: c.lastCustomerMessageAt ?? keep.lastCustomerMessageAt, status: c.status, assigneeId: c.assigneeId ?? keep.assigneeId } : {}),
              });
              await m.delete(Conversation, { id: c.id });
              moved.merged++;
            } else {
              await m.update(Conversation, { id: c.id }, { contactId: old.id });
            }
          }
          await m.update(Lead, { contactId: dup.id }, { contactId: old.id });
          await m.delete(Contact, { id: dup.id });
        }
        await m.update(Contact, { id: old.id }, { pageId: to.id });
        await m.update(Conversation, { contactId: old.id }, { pageId: to.id });
        moved.customers++;
      }
      await m.update(Page, { id: to.id }, { ownerUserId: from.ownerUserId });
      await m.update(Page, { id: from.id }, { isActive: false, linkConnected: false, linkNote: `Đã thay bằng số ${to.name}`, linkChangedAt: new Date() });
    });
    await this.bridge.remove(zaloUid(from.externalId)).catch((e) => this.log.warn(`bridge remove: ${e.message}`));
    await this.audit.log(u.id, 'zalo.replace', 'page', from.id, { to: to.id, ...moved });
    this.log.log(`Zalo ${from.name} replaced by ${to.name}: ${moved.customers} customers, ${moved.merged} chats merged`);
    return { ok: true, ...moved };
  }

  /** Admin: pin a Zalo account (its future chats) to one sale, or null to share them out by routing. */
  async setOwner(u: AuthUser, id: string, ownerUserId: string | null) {
    if (!isAdmin(u)) throw new ForbiddenException();
    const p = await this.own(u, id);
    ownerUserId = ownerUserId || null;
    if (ownerUserId && !(await this.users.findOneBy({ id: ownerUserId, isActive: true }))) throw new BadRequestException('Nhân viên không hợp lệ');
    await this.pages.update({ id: p.id }, { ownerUserId });
    await this.audit.log(u.id, 'zalo.owner', 'page', id, { from: p.ownerUserId, to: ownerUserId });
    return { ok: true };
  }
}
