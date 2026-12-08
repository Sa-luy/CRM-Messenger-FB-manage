import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, Param, Post, Query, Res, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Throttle } from '@nestjs/throttler';
import { User } from '../../database/entities';
import { AuthService } from '../auth/auth.service';
import type { Response } from 'express';
import { randomBytes } from 'crypto';
import { IsArray, IsString } from 'class-validator';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/auth.decorators';
import { GraphClient } from '../channels/facebook/graph.client';
import { FacebookCredentialsService } from '../settings/fb-credentials';
import { PagesService } from './pages.service';

// FR-1.8: pages_read_user_content (read comments) + pages_manage_engagement (reply to / hide comments)
const SCOPES = ['pages_show_list', 'pages_messaging', 'pages_manage_metadata', 'pages_read_engagement', 'pages_read_user_content', 'pages_manage_engagement', 'business_management'];
const TTL = 15 * 60_000;
/** Staff sign-in with Facebook needs only the public profile (id + name). */
const USER_SCOPES = ['public_profile'];
type StateKind = 'pages' | 'login' | 'link';

type FoundPage = { id: string; name: string; pictureUrl: string | null; token: string; canMessage: boolean };

/**
 * spec: FR-1.1 — connect fanpages with "Login with Facebook" instead of pasting tokens.
 * code → user token → long-lived user token → /me/accounts (page tokens that do not expire).
 * State and found pages are kept in memory for 15 minutes (single-instance deployment).
 */
@Injectable()
export class FacebookLoginService {
  private readonly log = new Logger('FacebookLogin');
  private states = new Map<string, { userId: string | null; kind: StateKind; exp: number }>();
  /** One-time codes handed to the login page after "Đăng nhập bằng Facebook" (exchanged for a JWT). */
  private loginCodes = new Map<string, { token: string; exp: number }>();
  private sessions = new Map<string, { userId: string; exp: number; pages: FoundPage[] }>();

  constructor(
    private readonly creds: FacebookCredentialsService,
    private readonly graph: GraphClient,
    private readonly pages: PagesService,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly auth: AuthService,
  ) {}

  private sweep() {
    const now = Date.now();
    for (const m of [this.states, this.sessions, this.loginCodes] as Map<string, { exp: number }>[]) for (const [k, v] of m) if (v.exp < now) m.delete(k);
  }

  loginUrl(userId: string | null, kind: StateKind = 'pages') {
    const appId = this.creds.appId();
    if (!appId) throw new BadRequestException('Chưa nhập App ID (Quản trị → Fanpage → Meta App)');
    if (!this.creds.appSecret()) throw new BadRequestException('Chưa nhập App Secret');
    this.sweep();
    const state = randomBytes(16).toString('hex');
    this.states.set(state, { userId, kind, exp: Date.now() + TTL });
    const u = new URL('https://www.facebook.com/dialog/oauth');
    u.searchParams.set('client_id', appId);
    u.searchParams.set('redirect_uri', this.creds.oauthRedirectUrl());
    u.searchParams.set('state', state);
    u.searchParams.set('scope', (kind === 'pages' ? SCOPES : USER_SCOPES).join(','));
    u.searchParams.set('response_type', 'code');
    // ask again for permissions the person declined (or unticked) on an earlier connect
    if (kind === 'pages') u.searchParams.set('auth_type', 'rerequest');
    return { url: u.toString() };
  }

  /** Profile → "Liên kết Facebook" / login page → "Đăng nhập bằng Facebook": the Facebook person behind the code. */
  private async fbPerson(code: string) {
    const short = await this.graph.oauthToken({
      client_id: this.creds.appId(), client_secret: this.creds.appSecret(), redirect_uri: this.creds.oauthRedirectUrl(), code,
    });
    return this.graph.request<{ id: string; name: string }>('GET', 'me?fields=id,name', short.access_token);
  }

  private async userCallback(kind: 'login' | 'link', userId: string | null, code: string) {
    const base = this.creds.publicUrl();
    const person = await this.fbPerson(code);
    if (kind === 'link') {
      const other = await this.users.findOneBy({ facebookId: person.id });
      if (other && other.id !== userId) return `${base}/profile?${new URLSearchParams({ fbError: `Facebook ${person.name} đã liên kết với tài khoản ${other.email}.` })}`;
      await this.users.update({ id: userId! }, { facebookId: person.id, facebookName: person.name });
      return `${base}/profile?fbLinked=1`;
    }
    const user = await this.users.findOneBy({ facebookId: person.id });
    if (!user || !user.isActive) {
      return `${base}/login?${new URLSearchParams({ fbError: `Facebook ${person.name} chưa liên kết với tài khoản nào. Đăng nhập bằng email rồi vào Hồ sơ cá nhân → Liên kết Facebook.` })}`;
    }
    const key = randomBytes(24).toString('hex');
    this.loginCodes.set(key, { token: this.auth.issue(user), exp: Date.now() + 60_000 });
    return `${base}/login?fbcode=${key}`;
  }

  /** Swap the one-time code from the login redirect for the JWT (codes live 60s, single use). */
  exchange(code: string) {
    this.sweep();
    const c = this.loginCodes.get(code);
    this.loginCodes.delete(code);
    if (!c) throw new UnauthorizedException('Phiên đăng nhập Facebook đã hết hạn, thử lại.');
    return { token: c.token };
  }

  async unlink(userId: string) {
    await this.users.update({ id: userId }, { facebookId: null, facebookName: null });
    return { ok: true };
  }

  /** Returns the admin URL to send the browser back to. */
  async callback(q: { code?: string; state?: string; error_description?: string; error?: string }) {
    const back = (params: Record<string, string>) => `${this.creds.publicUrl()}/admin/pages?${new URLSearchParams(params)}`;
    const st = q.state ? this.states.get(q.state) : undefined;
    if (q.state) this.states.delete(q.state);
    if (!st || st.exp < Date.now()) return back({ fbError: 'Phiên đăng nhập hết hạn, bấm lại "Kết nối bằng Facebook".' });
    if (st.kind !== 'pages') {
      const to = st.kind === 'login' ? 'login' : 'profile';
      if (!q.code) return `${this.creds.publicUrl()}/${to}?${new URLSearchParams({ fbError: q.error_description || q.error || 'Bạn đã huỷ đăng nhập Facebook.' })}`;
      try { return await this.userCallback(st.kind, st.userId, q.code); }
      catch (e: any) {
        this.log.warn(`Facebook ${st.kind} failed: ${e.message}`);
        return `${this.creds.publicUrl()}/${to}?${new URLSearchParams({ fbError: `Facebook báo lỗi: ${e.message}` })}`;
      }
    }
    if (!q.code) return back({ fbError: q.error_description || q.error || 'Bạn đã huỷ đăng nhập Facebook.' });
    try {
      const base = { client_id: this.creds.appId(), client_secret: this.creds.appSecret() };
      const short = await this.graph.oauthToken({ ...base, redirect_uri: this.creds.oauthRedirectUrl(), code: q.code });
      const long = await this.graph.oauthToken({ ...base, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
      const found = (await this.graph.myPages(long.access_token))
        .filter((p) => p.access_token)
        .map((p) => ({
          id: p.id, name: p.name, pictureUrl: p.picture?.data?.url ?? null, token: p.access_token!,
          canMessage: !p.tasks || p.tasks.includes('MESSAGING') || p.tasks.includes('MANAGE'),
        }));
      const key = randomBytes(16).toString('hex');
      this.sessions.set(key, { userId: st.userId!, exp: Date.now() + TTL, pages: found });
      const missing = await this.missingScopes(long.access_token);
      return back(missing.length ? { fb: key, missing: missing.join(',') } : { fb: key });
    } catch (e: any) {
      this.log.warn(`OAuth failed: ${e.message}`);
      return back({ fbError: `Facebook báo lỗi: ${e.message}` });
    }
  }

  /** Permissions we asked for that the person did not grant (unticked in the dialog, or declined earlier). */
  private async missingScopes(userToken: string) {
    try {
      const r = await this.graph.request<{ data: { permission: string; status: string }[] }>('GET', 'me/permissions', userToken);
      const granted = new Set(r.data.filter((p) => p.status === 'granted').map((p) => p.permission));
      return SCOPES.filter((s) => !granted.has(s));
    } catch (e: any) {
      this.log.warn(`me/permissions failed: ${e.message}`);
      return [];
    }
  }

  private session(key: string, userId: string) {
    this.sweep();
    const s = this.sessions.get(key);
    if (!s || s.userId !== userId) throw new NotFoundException('Phiên chọn fanpage đã hết hạn, hãy kết nối lại.');
    return s;
  }

  async listFound(key: string, userId: string) {
    const s = this.session(key, userId);
    const connected = new Set((await this.pages.list()).filter((p) => p.isActive).map((p) => p.externalId));
    return s.pages.map(({ token, ...p }) => ({ ...p, connected: connected.has(p.id) }));
  }

  async connect(key: string, pageIds: string[], userId: string) {
    const s = this.session(key, userId);
    const results: { id: string; name: string; ok: boolean; error?: string }[] = [];
    for (const id of pageIds) {
      const p = s.pages.find((x) => x.id === id);
      if (!p) continue;
      try { await this.pages.connect(p.id, p.token, userId); results.push({ id, name: p.name, ok: true }); }
      catch (e: any) { results.push({ id, name: p.name, ok: false, error: e.message }); }
    }
    return results;
  }
}

class ConnectFoundDto { @IsArray() @IsString({ each: true }) pageIds: string[]; }

@Controller('facebook-login')
export class FacebookLoginController {
  constructor(private readonly svc: FacebookLoginService) {}

  /* FR-6.12 */ @Roles('SUPER_ADMIN') @Get('url')
  url(@CurrentUser() me: AuthUser) { return this.svc.loginUrl(me.id); }

  @Public() @Get('callback')
  async callback(@Query() q: Record<string, string>, @Res() res: Response) {
    res.redirect(await this.svc.callback(q));
  }

  /** Staff sign-in / account linking with Facebook (profile page, login page). */
  @Public() @Get('login-url')
  userLoginUrl() { return this.svc.loginUrl(null, 'login'); }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('exchange')
  exchange(@Body() body: { code?: string }) { return this.svc.exchange(String(body?.code ?? '')); }

  @Get('link-url')
  linkUrl(@CurrentUser() me: AuthUser) { return this.svc.loginUrl(me.id, 'link'); }

  @Delete('link')
  unlink(@CurrentUser() me: AuthUser) { return this.svc.unlink(me.id); }

  @Roles('SUPER_ADMIN') @Get('sessions/:key')
  list(@Param('key') key: string, @CurrentUser() me: AuthUser) { return this.svc.listFound(key, me.id); }

  @Roles('SUPER_ADMIN') @Post('sessions/:key')
  connect(@Param('key') key: string, @Body() dto: ConnectFoundDto, @CurrentUser() me: AuthUser) {
    return this.svc.connect(key, dto.pageIds, me.id);
  }
}
