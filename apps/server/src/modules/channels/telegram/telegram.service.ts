import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { In, Repository } from 'typeorm';
import { Page, Setting, User } from '../../../database/entities';
import { AuthUser, isAdmin, isSuper } from '../../../common/auth.decorators';
import { decrypt, encrypt } from '../../../common/crypto.util';
import { InboundAttachment } from '../core/channel.types';
import { InboundService } from '../../conversations/inbound.service';
import { MediaService } from '../../media/media.service';
import { PagesService } from '../../pages/pages.service';
import { AuditService } from '../../audit/audit.service';
import { TelegramAdapter, TelegramDrivers, TGU_PREFIX } from './telegram.adapter';
import { TgApiCreds, TgDriver, TgDriverFactory, TgIncoming, TgLogin, tgErrorText } from './tg-driver';

export const TG_FACTORY = 'TG_FACTORY';
const CREDS_KEY = 'secret.telegram.api';
/** Larger files are not downloaded into the inbox (a note says so). */
const MAX_FILE = 50 * 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The Telegram API ID / hash the Super Admin saved (encrypted), or null. */
export async function readTgCreds(settings: Repository<Setting>, encKey: string): Promise<TgApiCreds | null> {
  const row = await settings.findOneBy({ key: CREDS_KEY });
  if (!row?.value) return null;
  try { return JSON.parse(decrypt(String(row.value), encKey)); } catch { return null; }
}

export interface TelegramAccountView {
  id: string; name: string; ownerUserId: string | null; ownerName?: string | null;
  connected: boolean; note: string | null; changedAt: Date | null; groups: number;
}

/**
 * spec: FR-9.5 — Telegram cá nhân. A sale links their own Telegram account (phone → code → 2-step password) in Hồ sơ; the
 * session (GramJS StringSession) is kept AES-encrypted in Page.accessTokenEnc (channel TELEGRAM, externalId "tgu:<id>",
 * ownerUserId = the sale). Only the internal groups the sale ticks (Page.chatIds) come to the inbox, and only that sale
 * sees and answers them ("tele của ai thì người đó trả lời") — admins included. The Super Admin sets the Telegram API
 * ID / hash (my.telegram.org) once.
 */
@Injectable()
export class TelegramAccountsService implements OnModuleInit {
  private readonly log = new Logger('TelegramAccounts');
  private readonly logins = new Map<string, { userId: string; login: TgLogin; at: number }>();
  private readonly chats = new Map<string, Set<string>>();

  constructor(
    @InjectRepository(Page) private readonly pages: Repository<Page>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Setting) private readonly settings: Repository<Setting>,
    @Inject(TG_FACTORY) private readonly factory: TgDriverFactory,
    private readonly drivers: TelegramDrivers,
    private readonly adapter: TelegramAdapter,
    private readonly inbound: InboundService,
    private readonly pagesService: PagesService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private get encKey() {
    const k = this.config.get<string>('encryptionKey');
    if (!k) throw new BadRequestException('ENCRYPTION_KEY chưa được cấu hình');
    return k;
  }

  onModuleInit() {
    // sessions reconnect in the background: Telegram being slow must not hold the server start
    setImmediate(() => this.restoreAll().catch((e) => this.log.error(e?.stack ?? e)));
  }

  // ---------- API ID / hash (Super Admin, FR-6.12) ----------

  creds() { return readTgCreds(this.settings, this.encKey); }

  async credsStatus() {
    const c = await this.creds();
    return { set: !!c, apiId: c?.apiId ?? null, hashHint: c ? `••••${c.apiHash.slice(-4)}` : '' };
  }

  async setCreds(u: AuthUser, apiId: unknown, apiHash: unknown) {
    if (!isSuper(u)) throw new ForbiddenException();
    const id = Number(apiId);
    let hash = String(apiHash ?? '').trim();
    if (id && !hash) hash = (await this.creds())?.apiHash ?? ''; // new API ID, same hash
    if (!id && !hash) {
      await this.settings.save({ key: CREDS_KEY, value: '' });
    } else {
      if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('API ID là một dãy số (my.telegram.org → API development tools)');
      if (!/^[a-f0-9]{32}$/i.test(hash)) throw new BadRequestException('API hash gồm 32 ký tự 0-9, a-f');
      await this.settings.save({ key: CREDS_KEY, value: encrypt(JSON.stringify({ apiId: id, apiHash: hash }), this.encKey) });
      setImmediate(() => this.restoreAll().catch(() => undefined));
    }
    await this.audit.log(u.id, 'telegram.app', 'setting', CREDS_KEY, { apiId: id || null });
    return this.credsStatus();
  }

  // ---------- sessions ----------

  private async session(pageId: string) {
    const row = await this.pages.createQueryBuilder('p').addSelect('p.accessTokenEnc').where('p.id = :id', { id: pageId }).getOne();
    return row?.accessTokenEnc ? decrypt(row.accessTokenEnc, this.encKey) : '';
  }

  private async setStatus(page: Page, connected: boolean, note: string | null) {
    if (page.linkConnected === connected && page.linkNote === (connected ? null : note)) return;
    await this.pages.update({ id: page.id }, { linkConnected: connected, linkNote: connected ? null : note, linkChangedAt: new Date() });
    page.linkConnected = connected; page.linkNote = connected ? null : note;
  }

  private attach(page: Page, d: TgDriver) {
    const old = this.drivers.find(page.externalId);
    if (old && old !== d) old.close().catch(() => undefined);
    this.drivers.set(page.externalId, d);
    this.chats.set(page.id, new Set(page.chatIds ?? []));
    d.onMessage((m) => this.onIncoming(page.id, m).catch((e) => this.log.error(`message on ${page.id}: ${e?.stack ?? e}`)));
  }

  private async connect(page: Page) {
    try {
      const d = await this.factory.restore(await this.session(page.id));
      this.attach(page, d);
      await this.setStatus(page, true, null);
    } catch (e) {
      this.log.warn(`telegram ${page.id}: ${e.message}`);
      await this.setStatus(page, false, e.message);
    }
  }

  async restoreAll() {
    for (const p of await this.pages.findBy({ channel: 'TELEGRAM', isActive: true })) {
      if (!this.drivers.find(p.externalId)) await this.connect(p);
    }
  }

  /** Every 2 minutes: a session logged out from the phone shows as disconnected; a dropped one is retried. */
  @Interval(120_000)
  async health() {
    for (const p of await this.pages.findBy({ channel: 'TELEGRAM', isActive: true })) {
      const d = this.drivers.find(p.externalId);
      if (!d) {
        if (!/đăng xuất|vô hiệu/i.test(p.linkNote ?? '')) await this.connect(p);
        continue;
      }
      try { await d.check(); await this.setStatus(p, true, null); }
      catch (e) {
        await this.setStatus(p, false, tgErrorText(e));
        this.drivers.delete(p.externalId);
        await d.close().catch(() => undefined);
      }
    }
  }

  // ---------- incoming ----------

  private async onIncoming(pageId: string, m: TgIncoming) {
    if (!this.chats.get(pageId)?.has(m.chatId)) return; // only the groups the sale chose
    const page = await this.pages.findOneBy({ id: pageId, isActive: true });
    if (!page) return;
    if (m.out) {
      // our own reply from the inbox may come back as an update before its id is saved
      await sleep(1500);
      if (this.drivers.wasSent(page.externalId, m.chatId, m.msgId)) return;
    }
    const attachments: InboundAttachment[] = [];
    const notes: string[] = [];
    for (const f of m.files) {
      if (f.size > MAX_FILE) { notes.push(`[Tệp ${f.name} trên 50MB — xem trên Telegram]`); continue; }
      try {
        const saved = await this.media.save(await f.download(), f.mime, f.name);
        attachments.push({ type: f.type, url: saved.url, name: saved.name, mime: saved.mime, size: saved.size });
      } catch (e) {
        this.log.warn(`file download failed: ${e.message}`);
        notes.push(`[Không tải được tệp: ${f.name}]`);
      }
    }
    await this.inbound.handleMany(this.adapter.parseWebhook({ pageExternalId: page.externalId, pageName: page.name, m, attachments, notes }));
  }

  // ---------- login (the sale themself) ----------

  private normalizePhone(raw: string) {
    let p = String(raw ?? '').replace(/[\s.()-]/g, '');
    if (p.startsWith('00')) p = '+' + p.slice(2);
    if (p.startsWith('0')) p = '+84' + p.slice(1);
    if (!p.startsWith('+')) p = '+' + p;
    if (!/^\+\d{9,15}$/.test(p)) throw new BadRequestException('Số điện thoại không hợp lệ');
    return p;
  }

  async startLogin(u: AuthUser, phone: string) {
    const p = this.normalizePhone(phone);
    let login: TgLogin;
    try { login = await this.factory.startLogin(p); } catch (e) { throw new BadRequestException(e.message); }
    const id = randomUUID();
    for (const [k, v] of this.logins) if (Date.now() - v.at > 15 * 60_000) { v.login.cancel().catch(() => undefined); this.logins.delete(k); }
    this.logins.set(id, { userId: u.id, login, at: Date.now() });
    return { id, step: 'code' as const };
  }

  private pending(u: AuthUser, id: string) {
    const l = this.logins.get(id);
    if (!l || l.userId !== u.id) throw new NotFoundException('Phiên đăng nhập đã hết hạn — bắt đầu lại');
    return l;
  }

  async submitCode(u: AuthUser, id: string, code: string) {
    const l = this.pending(u, id);
    let step;
    try { step = await l.login.code(String(code ?? '').replace(/\D/g, '')); } catch (e) { throw new BadRequestException(e.message); }
    return step === 'done' ? this.finish(u, id) : { id, step };
  }

  async submitPassword(u: AuthUser, id: string, password: string) {
    const l = this.pending(u, id);
    try { await l.login.password(String(password ?? '')); } catch (e) { throw new BadRequestException(e.message); }
    return this.finish(u, id);
  }

  async cancelLogin(u: AuthUser, id: string) {
    const l = this.logins.get(id);
    if (l?.userId === u.id) { await l.login.cancel(); this.logins.delete(id); }
    return { ok: true };
  }

  private async finish(u: AuthUser, id: string) {
    const l = this.pending(u, id);
    this.logins.delete(id);
    const d = await l.login.driver();
    const me = d.me();
    const externalId = `${TGU_PREFIX}${me.id}`;
    const existing = await this.pages.findOneBy({ externalId });
    if (existing?.isActive && existing.ownerUserId !== u.id) {
      await d.close();
      throw new ForbiddenException('Tài khoản Telegram này đã được nhân viên khác gắn — nhờ họ gỡ trước');
    }
    if (existing && existing.channel !== 'TELEGRAM') { await d.close(); throw new BadRequestException('Trùng mã tài khoản'); }
    const page = await this.pages.save(this.pages.create({
      ...(existing ?? {}), channel: 'TELEGRAM', externalId, name: me.phone ? `${me.name} · ${me.phone}` : me.name,
      pictureUrl: existing?.pictureUrl ?? null, accessTokenEnc: encrypt(d.session(), this.encKey),
      isActive: true, ownerUserId: u.id, chatIds: existing?.chatIds ?? [],
      linkConnected: true, linkNote: null, linkChangedAt: new Date(),
    }));
    this.pagesService.forgetToken(page.id);
    this.attach(page, d);
    await this.audit.log(u.id, 'telegram.connect', 'page', page.id, { tgUser: me.id });
    return { id, step: 'done' as const, accountId: page.id };
  }

  // ---------- accounts ----------

  private view(p: Page, owners: User[] = []): TelegramAccountView {
    return {
      id: p.id, name: p.name, ownerUserId: p.ownerUserId, ownerName: owners.find((o) => o.id === p.ownerUserId)?.name ?? null,
      connected: !!p.linkConnected && !!this.drivers.find(p.externalId), note: p.linkNote, changedAt: p.linkChangedAt, groups: p.chatIds?.length ?? 0,
    };
  }

  /** The user's own accounts (every role) — the inbox shows the Telegram tab when there is one. */
  async mine(u: AuthUser) {
    const rows = await this.pages.find({ where: { channel: 'TELEGRAM', isActive: true, ownerUserId: u.id }, order: { createdAt: 'ASC' } });
    return rows.map((p) => this.view(p));
  }

  /** Admins: who linked which account and its state — never the chats. */
  async all(u: AuthUser) {
    if (!isAdmin(u)) throw new ForbiddenException();
    const rows = await this.pages.find({ where: { channel: 'TELEGRAM', isActive: true }, order: { createdAt: 'ASC' } });
    const owners = await this.users.findBy({ id: In(rows.map((r) => r.ownerUserId).filter((x): x is string => !!x)) });
    return rows.map((p) => this.view(p, owners));
  }

  private async own(u: AuthUser, id: string) {
    const p = await this.pages.findOneBy({ id, channel: 'TELEGRAM', isActive: true });
    if (!p) throw new NotFoundException();
    if (p.ownerUserId !== u.id) throw new ForbiddenException('Chỉ chủ tài khoản Telegram làm được việc này');
    return p;
  }

  async groups(u: AuthUser, id: string) {
    const p = await this.own(u, id);
    let list;
    try { list = await this.drivers.get(p.externalId).groups(); } catch (e) { throw new BadRequestException(tgErrorText(e)); }
    const sel = new Set(p.chatIds ?? []);
    return list.map((g) => ({ ...g, selected: sel.has(g.id) }));
  }

  async setGroups(u: AuthUser, id: string, chatIds: unknown) {
    const p = await this.own(u, id);
    if (!Array.isArray(chatIds) || chatIds.some((c) => !/^-?\d{1,20}$/.test(String(c)))) throw new BadRequestException('Danh sách nhóm không hợp lệ');
    const ids = [...new Set(chatIds.map(String))].slice(0, 200);
    await this.pages.update({ id }, { chatIds: ids });
    this.chats.set(id, new Set(ids));
    await this.audit.log(u.id, 'telegram.groups', 'page', id, { count: ids.length });
    return { ok: true, groups: ids.length };
  }

  async reconnect(u: AuthUser, id: string) {
    const p = await this.own(u, id);
    await this.connect(p);
    const fresh = await this.pages.findOneByOrFail({ id });
    if (!fresh.linkConnected) throw new BadRequestException(fresh.linkNote ?? 'Không kết nối được');
    return { ok: true };
  }

  /** The owner, or the Super Admin (a sale who left): logs the session out of Telegram too. */
  async remove(u: AuthUser, id: string) {
    const p = await this.pages.findOneBy({ id, channel: 'TELEGRAM', isActive: true });
    if (!p) throw new NotFoundException();
    if (p.ownerUserId !== u.id && !isSuper(u)) throw new ForbiddenException();
    const d = this.drivers.find(p.externalId);
    this.drivers.delete(p.externalId);
    this.chats.delete(id);
    if (d) await d.close(true).catch(() => undefined);
    await this.pages.update({ id }, {
      isActive: false, linkConnected: false, linkNote: 'Đã gỡ', linkChangedAt: new Date(), accessTokenEnc: encrypt('', this.encKey),
    });
    this.pagesService.forgetToken(id);
    await this.audit.log(u.id, 'telegram.disconnect', 'page', id);
    return { ok: true };
  }
}
