import {
  BadRequestException, Body, Controller, Get, Injectable, Logger, Module, OnModuleInit, Put, Query, Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import type { Response } from 'express';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser, Public, Roles } from '../../../common/auth.decorators';
import { decrypt, encrypt } from '../../../common/crypto.util';
import { Page, Setting } from '../../../database/entities';
import { AuditService } from '../../audit/audit.service';
import { MediaService } from '../../media/media.service';

/**
 * spec: FR-9.3 — TikTok API for Business, "TikTok accounts" (organic): a TikTok Business account is connected by its
 * holder through the app's "TikTok account holder authorization URL"; we keep the short-term access token (1 day) and
 * the refresh token (1 year) encrypted in the page row and renew the access token before it expires.
 * Docs: business-api.tiktok.com/portal/docs — /tt_user/oauth2/token/, /tt_user/oauth2/refresh_token/, /business/get/,
 * /business/video/list/, /business/comment/list/, /business/comment/reply/list/, /business/comment/reply/create/,
 * /business/comment/hide/. Direct messages need a separate TikTok review: not used.
 */
const BASE = () => (process.env.TIKTOK_BASE_URL ?? 'https://business-api.tiktok.com/open_api/v1.3').replace(/\/$/, '');
const APPID_KEY = 'tiktok.appId';
const SECRET_KEY = 'secret.tiktok.appSecret';
const AUTHURL_KEY = 'tiktok.authUrl';

export class TikTokError extends Error {
  constructor(readonly code: number, message: string) { super(`TikTok ${code}: ${message}`); }
}

/** What the page row's accessTokenEnc holds for a TIKTOK page (JSON, encrypted). */
interface TikTokTokens { access: string; refresh: string; accessExp: number; refreshExp: number }

export interface TikTokVideo { item_id: string; caption?: string; thumbnail_url?: string; share_url?: string; create_time?: string }
export interface TikTokComment {
  comment_id: string; video_id: string; parent_comment_id?: string; text?: string; create_time: string; replies?: number;
  owner?: boolean; status?: string; user_id?: string; unique_identifier?: string; username?: string; display_name?: string;
  profile_image?: string; image_url?: string; reply_list?: TikTokComment[];
}

/** FR-9.3 — TikTok app credentials, editable by the super admin (the Secret is encrypted and never sent back). */
@Injectable()
export class TikTokCredentials implements OnModuleInit {
  private appIdDb = '';
  private secretDb = '';
  private authUrlDb = '';
  constructor(@InjectRepository(Setting) private readonly repo: Repository<Setting>, private readonly config: ConfigService) {}
  private get key() { return this.config.get<string>('encryptionKey') ?? ''; }

  async onModuleInit() {
    for (const r of await this.repo.findBy([{ key: APPID_KEY }, { key: SECRET_KEY }, { key: AUTHURL_KEY }])) {
      if (r.key === APPID_KEY) this.appIdDb = String(r.value ?? '');
      if (r.key === AUTHURL_KEY) this.authUrlDb = String(r.value ?? '');
      if (r.key === SECRET_KEY && r.value) { try { this.secretDb = decrypt(String(r.value), this.key); } catch { this.secretDb = ''; } }
    }
  }

  appId() { return this.appIdDb || process.env.TIKTOK_APP_ID || ''; }
  secret() { return this.secretDb || process.env.TIKTOK_APP_SECRET || ''; }
  authUrl() { return this.authUrlDb; }
  publicUrl() { return (this.config.get<string>('publicUrl') ?? '').replace(/\/$/, ''); }
  /** Must equal the "TikTok account holder redirect URL" registered in the app: taken from the authorization URL. */
  redirectUri() {
    try { const r = new URL(this.authUrlDb).searchParams.get('redirect_uri'); if (r) return r; } catch { /* not set yet */ }
    return `${this.publicUrl()}/api/tiktok/account/callback`;
  }

  status() {
    const s = this.secret();
    return { appId: this.appId(), authUrl: this.authUrl(), secretSet: !!s, secretHint: s ? `••••${s.slice(-4)}` : '', redirectUri: this.redirectUri() };
  }

  async update(b: { appId?: string; secret?: string; authUrl?: string }) {
    if (b.appId !== undefined) {
      const v = b.appId.trim();
      if (v && !/^\d{5,25}$/.test(v)) throw new BadRequestException('App ID TikTok chỉ gồm chữ số');
      await this.repo.save({ key: APPID_KEY, value: v }); this.appIdDb = v;
    }
    if (b.secret !== undefined) {
      const v = b.secret.trim();
      if (v && !/^[\w-]{16,128}$/.test(v)) throw new BadRequestException('Secret TikTok không hợp lệ (My Apps → App Detail → Basic Information)');
      await this.repo.save({ key: SECRET_KEY, value: v ? encrypt(v, this.key) : '' }); this.secretDb = v;
    }
    if (b.authUrl !== undefined) {
      const v = b.authUrl.trim();
      if (v) {
        let u: URL;
        try { u = new URL(v); } catch { throw new BadRequestException('Authorization URL không hợp lệ'); }
        if (u.protocol !== 'https:' || !/(^|\.)tiktok\.com$/.test(u.hostname)) throw new BadRequestException('Authorization URL phải là link https của tiktok.com (My Apps → TikTok account holder authorization URL)');
      }
      await this.repo.save({ key: AUTHURL_KEY, value: v }); this.authUrlDb = v;
    }
    return this.status();
  }
}

@Injectable()
export class TikTokApi {
  private readonly log = new Logger('TikTokApi');
  private readonly cache = new Map<string, TikTokTokens>();
  constructor(
    @InjectRepository(Page) private readonly pages: Repository<Page>,
    private readonly creds: TikTokCredentials,
    private readonly config: ConfigService,
  ) {}
  private get key() { return this.config.get<string>('encryptionKey') ?? ''; }

  private async call<T>(method: 'GET' | 'POST', path: string, token: string | null, params: Record<string, unknown>): Promise<T> {
    const url = new URL(`${BASE()}${path}`);
    const init: RequestInit = { method, headers: { 'Content-Type': 'application/json', ...(token ? { 'Access-Token': token } : {}) } };
    if (method === 'GET') {
      for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    } else init.body = JSON.stringify(params);
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    const j = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: T } | null;
    if (!j) throw new TikTokError(res.status, `HTTP ${res.status}`);
    if (j.code !== 0) throw new TikTokError(j.code ?? -1, j.message ?? 'lỗi không rõ');
    return (j.data ?? {}) as T;
  }

  private tokensOf(d: { access_token: string; refresh_token: string; expires_in: number; refresh_token_expires_in: number }): TikTokTokens {
    const now = Date.now();
    return { access: d.access_token, refresh: d.refresh_token, accessExp: now + d.expires_in * 1000, refreshExp: now + d.refresh_token_expires_in * 1000 };
  }

  /** auth_code (valid 10 minutes, once) → tokens + open_id of the TikTok account. */
  async exchange(code: string) {
    if (!this.creds.appId() || !this.creds.secret()) throw new BadRequestException('Chưa nhập App ID / Secret TikTok');
    const d = await this.call<{ access_token: string; refresh_token: string; expires_in: number; refresh_token_expires_in: number; open_id: string; scope: string }>(
      'POST', '/tt_user/oauth2/token/', null,
      { client_id: this.creds.appId(), client_secret: this.creds.secret(), grant_type: 'authorization_code', auth_code: code, redirect_uri: this.creds.redirectUri() });
    return { openId: d.open_id, scope: d.scope, tokens: this.tokensOf(d) };
  }

  encryptTokens(t: TikTokTokens) { return encrypt(JSON.stringify(t), this.key); }

  forget(pageId: string) { this.cache.delete(pageId); }

  /** A valid access token for the page, renewed with the refresh token when it has less than 30 minutes left. */
  async token(page: Pick<Page, 'id' | 'name'>): Promise<string> {
    let t = this.cache.get(page.id);
    if (!t) {
      const row = await this.pages.createQueryBuilder('p').addSelect('p.accessTokenEnc').where('p.id = :id', { id: page.id }).getOneOrFail();
      t = JSON.parse(decrypt(row.accessTokenEnc, this.key)) as TikTokTokens;
    }
    if (t.accessExp - Date.now() < 30 * 60_000) {
      if (t.refreshExp < Date.now()) throw new TikTokError(-1, `Quyền truy cập TikTok "${page.name}" đã hết hạn — kết nối lại tài khoản TikTok`);
      const d = await this.call<{ access_token: string; refresh_token: string; expires_in: number; refresh_token_expires_in: number }>(
        'POST', '/tt_user/oauth2/refresh_token/', null,
        { client_id: this.creds.appId(), client_secret: this.creds.secret(), grant_type: 'refresh_token', refresh_token: t.refresh });
      t = this.tokensOf(d);
      await this.pages.update({ id: page.id }, { accessTokenEnc: this.encryptTokens(t) });
      this.log.log(`renewed TikTok token for ${page.name}`);
    }
    this.cache.set(page.id, t);
    return t.access;
  }

  profile(openId: string, token: string) {
    return this.call<{ display_name?: string; username?: string; profile_image?: string }>('GET', '/business/get/', token,
      { business_id: openId, fields: ['display_name', 'username', 'profile_image'] });
  }

  async videos(page: Page, max = 10) {
    const d = await this.call<{ videos?: TikTokVideo[] }>('GET', '/business/video/list/', await this.token(page),
      { business_id: page.externalId, fields: ['item_id', 'caption', 'thumbnail_url', 'share_url', 'create_time'], max_count: Math.min(max, 20) });
    return d.videos ?? [];
  }

  async video(page: Page, videoId: string): Promise<TikTokVideo | null> {
    const d = await this.call<{ videos?: TikTokVideo[] }>('GET', '/business/video/list/', await this.token(page),
      { business_id: page.externalId, fields: ['item_id', 'caption', 'thumbnail_url', 'share_url', 'create_time'], filters: { video_ids: [videoId] } });
    return d.videos?.[0] ?? null;
  }

  /** Newest comments first (with up to 3 replies each). */
  async comments(page: Page, videoId: string) {
    const d = await this.call<{ comments?: TikTokComment[] }>('GET', '/business/comment/list/', await this.token(page),
      { business_id: page.externalId, video_id: videoId, include_replies: true, sort_field: 'create_time', sort_order: 'desc', max_count: 30 });
    return d.comments ?? [];
  }

  async replies(page: Page, videoId: string, commentId: string) {
    const d = await this.call<{ comments?: TikTokComment[] }>('GET', '/business/comment/reply/list/', await this.token(page),
      { business_id: page.externalId, video_id: videoId, comment_id: commentId, sort_field: 'create_time', sort_order: 'desc', max_count: 30 });
    return d.comments ?? [];
  }

  async reply(page: Page, videoId: string, commentId: string, text: string) {
    const d = await this.call<{ comment_id: string }>('POST', '/business/comment/reply/create/', await this.token(page),
      { business_id: page.externalId, video_id: videoId, comment_id: commentId, text: text.slice(0, 1200) });
    return { id: d.comment_id };
  }

  async hide(page: Page, videoId: string, commentId: string, hidden: boolean) {
    await this.call('POST', '/business/comment/hide/', await this.token(page),
      { business_id: page.externalId, video_id: videoId, comment_id: commentId, action: hidden ? 'HIDE' : 'UNHIDE' });
  }
}

/** FR-9.3 — "Kết nối TikTok": admin opens the authorization URL, TikTok sends the holder back with an auth_code. */
@Injectable()
export class TikTokLogin {
  private readonly log = new Logger('TikTokLogin');
  private states = new Map<string, { userId: string; exp: number }>();
  constructor(
    private readonly creds: TikTokCredentials,
    private readonly api: TikTokApi,
    @InjectRepository(Page) private readonly pages: Repository<Page>,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  connectUrl(userId: string) {
    if (!this.creds.authUrl()) throw new BadRequestException('Chưa nhập Authorization URL của TikTok (Quản trị → Fanpage → TikTok App)');
    if (!this.creds.appId() || !this.creds.secret()) throw new BadRequestException('Chưa nhập App ID / Secret TikTok');
    const now = Date.now();
    for (const [k, v] of this.states) if (v.exp < now) this.states.delete(k);
    const state = randomBytes(16).toString('hex');
    this.states.set(state, { userId, exp: now + 15 * 60_000 });
    const u = new URL(this.creds.authUrl());
    u.searchParams.set('state', state);
    return { url: u.toString() };
  }

  async callback(q: Record<string, string>) {
    const back = (p: string) => `${this.creds.publicUrl()}/admin/pages?${p}`;
    const st = q.state ? this.states.get(q.state) : undefined;
    if (q.state) this.states.delete(q.state);
    if (!st || st.exp < Date.now()) return back(`ttError=${encodeURIComponent('Phiên kết nối TikTok đã hết hạn, bấm "Kết nối TikTok" lại.')}`);
    const code = q.auth_code ?? q.code;
    if (!code) return back(`ttError=${encodeURIComponent(q.error_description ?? q.error ?? 'TikTok không trả mã xác thực (đã huỷ?)')}`);
    try {
      const { openId, tokens, scope } = await this.api.exchange(code);
      const prof = await this.api.profile(openId, tokens.access).catch(() => ({} as { display_name?: string; username?: string; profile_image?: string }));
      const picture = prof.profile_image ? (await this.media.ingestRemote(prof.profile_image, 'image', 'tiktok.jpg')).url : null;
      const existing = await this.pages.findOneBy({ externalId: openId });
      const saved = await this.pages.save(this.pages.create({
        ...(existing ?? {}), channel: 'TIKTOK', externalId: openId, isActive: true,
        name: prof.display_name || (prof.username ? `@${prof.username}` : 'TikTok'),
        pictureUrl: picture ?? existing?.pictureUrl ?? null, accessTokenEnc: this.api.encryptTokens(tokens),
      }));
      this.api.forget(saved.id);
      await this.audit.log(st.userId, 'page.connect', 'page', saved.id, { channel: 'TIKTOK', name: saved.name, scope });
      return back(`tt=${encodeURIComponent(saved.name)}`);
    } catch (e: any) {
      this.log.warn(`TikTok connect failed: ${e.message}`);
      return back(`ttError=${encodeURIComponent(e.message)}`);
    }
  }
}

@Controller('tiktok')
export class TikTokController {
  constructor(private readonly creds: TikTokCredentials, private readonly login: TikTokLogin) {}

  /* FR-6.12 */ @Roles('SUPER_ADMIN') @Get('settings') settings() { return this.creds.status(); }
  @Roles('SUPER_ADMIN') @Put('settings') save(@Body() b: { appId?: string; secret?: string; authUrl?: string }) { return this.creds.update(b ?? {}); }
  @Roles('SUPER_ADMIN') @Get('connect-url') url(@CurrentUser() me: AuthUser) { return this.login.connectUrl(me.id); }

  /** The "TikTok account holder redirect URL" registered in the app (with or without the trailing slash). */
  @Public() @Get('account/callback')
  async callback(@Query() q: Record<string, string>, @Res() res: Response) { res.redirect(await this.login.callback(q)); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Page, Setting])],
  controllers: [TikTokController],
  providers: [TikTokCredentials, TikTokApi, TikTokLogin],
  exports: [TikTokApi],
})
export class TikTokApiModule {}
