import { BadRequestException, Body, Controller, Get, Injectable, OnModuleInit, Put } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Setting } from '../../database/entities';
import { Roles } from '../../common/auth.decorators';
import { decrypt, encrypt } from '../../common/crypto.util';

const SECRET_KEY = 'secret.fb.appSecret';
const TOKEN_KEY = 'secret.fb.verifyToken';
const APPID_KEY = 'fb.appId';

/**
 * spec: FR-6.3 — Meta App Secret & webhook Verify Token are editable from the admin UI.
 * Stored in `settings` (App Secret AES-256-GCM encrypted, never returned to clients).
 * A value saved here overrides FB_APP_SECRET / FB_VERIFY_TOKEN from .env.
 */
@Injectable()
export class FacebookCredentialsService implements OnModuleInit {
  private appSecretDb = '';
  private verifyTokenDb = '';
  private appIdDb = '';
  constructor(
    @InjectRepository(Setting) private readonly repo: Repository<Setting>,
    private readonly config: ConfigService,
  ) {}

  private get key() { return this.config.get<string>('encryptionKey') ?? ''; }

  async onModuleInit() {
    const rows = await this.repo.findBy([{ key: SECRET_KEY }, { key: TOKEN_KEY }, { key: APPID_KEY }]);
    for (const r of rows) {
      if (r.key === APPID_KEY) this.appIdDb = String(r.value ?? '');
      if (r.key === TOKEN_KEY) this.verifyTokenDb = String(r.value ?? '');
      if (r.key === SECRET_KEY && r.value) {
        try { this.appSecretDb = decrypt(String(r.value), this.key); } catch { this.appSecretDb = ''; }
      }
    }
  }

  appId() { return this.appIdDb || this.config.get<string>('fb.appId') || ''; }
  publicUrl() { return (this.config.get<string>('publicUrl') ?? '').replace(/\/$/, ''); }
  oauthRedirectUrl() { return `${this.publicUrl()}/api/facebook-login/callback`; }
  appSecret() { return this.appSecretDb || this.config.get<string>('fb.appSecret') || ''; }
  verifyToken() { return this.verifyTokenDb || this.config.get<string>('fb.verifyToken') || ''; }

  status() {
    const secret = this.appSecret();
    return {
      appSecretSet: !!secret,
      appSecretSource: this.appSecretDb ? 'dashboard' : secret ? 'env' : 'none',
      appSecretHint: secret ? `••••${secret.slice(-4)}` : '',
      verifyToken: this.verifyToken(),
      appId: this.appId(),
      webhookUrl: `${this.publicUrl()}/api/webhooks/facebook`,
      oauthRedirectUrl: this.oauthRedirectUrl(),
    };
  }

  async update(body: { appId?: string; appSecret?: string; verifyToken?: string }) {
    if (body.appId !== undefined) {
      const v = body.appId.trim();
      if (v && !/^\d{5,20}$/.test(v)) throw new BadRequestException('App ID chỉ gồm chữ số');
      await this.repo.save({ key: APPID_KEY, value: v });
      this.appIdDb = v;
    }
    if (body.appSecret !== undefined) {
      const v = body.appSecret.trim();
      if (v && !/^[0-9a-f]{32}$/i.test(v)) throw new BadRequestException('App Secret phải gồm 32 ký tự hex (Meta App → Cài đặt → Thông tin cơ bản)');
      await this.repo.save({ key: SECRET_KEY, value: v ? encrypt(v, this.key) : '' });
      this.appSecretDb = v;
    }
    if (body.verifyToken !== undefined) {
      const v = body.verifyToken.trim() || randomBytes(16).toString('hex');
      if (!/^[\w.-]{8,128}$/.test(v)) throw new BadRequestException('Verify Token: 8–128 ký tự chữ, số, _ . -');
      await this.repo.save({ key: TOKEN_KEY, value: v });
      this.verifyTokenDb = v;
    }
    return this.status();
  }
}

/* FR-6.12 */ @Roles('SUPER_ADMIN')
@Controller('settings/facebook')
export class FacebookCredentialsController {
  constructor(private readonly creds: FacebookCredentialsService) {}
  @Get() get() { return this.creds.status(); }
  @Put() put(@Body() body: { appId?: string; appSecret?: string; verifyToken?: string }) { return this.creds.update(body ?? {}); }
}
