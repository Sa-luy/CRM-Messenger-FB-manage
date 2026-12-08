import { BadRequestException, Body, Controller, Get, Injectable, OnModuleInit, Post, Put } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Conversation, Lead, Page, Setting, User } from '../../database/entities';
import { Roles } from '../../common/auth.decorators';
import { decrypt, encrypt } from '../../common/crypto.util';

/** Lead fields that can be sent; the admin names the JSON key of each (empty = not sent). */
export const LEAD_FIELDS = ['name', 'phone', 'email', 'ownerEmail', 'address', 'need', 'status', 'source', 'note', 'tags', 'createdAt'] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];
export type LeadRecord = Record<LeadField, string>;

export interface CrmConfig {
  enabled: boolean; url: string; method: 'POST' | 'PUT' | 'PATCH'; headerName: string; fieldMap: Record<LeadField, string>;
}
export interface SheetConfig { enabled: boolean; url: string }

const DEFAULT_MAP: Record<LeadField, string> = {
  name: 'customer_name', phone: 'customer_phone', email: '', ownerEmail: 'email_user', address: 'customer_address',
  need: 'demand', status: '', source: '', note: 'required', tags: '', createdAt: '',
};
const CRM_KEY = 'integrations.crm';
const CRM_SECRET = 'secret.crm.key';
const SHEET_KEY = 'integrations.sheet';

export interface SendResult { ok: boolean; status: number; body: string; id?: string }

/**
 * spec: FR-5.8 — push leads to an external CRM (endpoint / auth header / field names set by the admin)
 * and append them to a Google Sheet through an Apps Script web app. Settings live in `settings`;
 * the CRM key is AES-256-GCM encrypted and never returned to clients.
 */
@Injectable()
export class IntegrationsService implements OnModuleInit {
  private crmCfg: CrmConfig = { enabled: false, url: '', method: 'POST', headerName: 'Authorization', fieldMap: { ...DEFAULT_MAP } };
  private crmKey = '';
  private sheetCfg: SheetConfig = { enabled: false, url: '' };

  constructor(
    @InjectRepository(Setting) private readonly settings: Repository<Setting>,
    @InjectRepository(Page) private readonly pages: Repository<Page>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    private readonly config: ConfigService,
  ) {}

  private get encKey() { return this.config.get<string>('encryptionKey') ?? ''; }

  async onModuleInit() {
    for (const r of await this.settings.findBy({ key: In([CRM_KEY, CRM_SECRET, SHEET_KEY]) })) {
      if (r.key === CRM_KEY) this.crmCfg = { ...this.crmCfg, ...(r.value as CrmConfig), fieldMap: { ...DEFAULT_MAP, ...((r.value as CrmConfig).fieldMap ?? {}) } };
      if (r.key === SHEET_KEY) this.sheetCfg = { ...this.sheetCfg, ...(r.value as SheetConfig) };
      if (r.key === CRM_SECRET && r.value) { try { this.crmKey = decrypt(String(r.value), this.encKey); } catch { this.crmKey = ''; } }
    }
    // older deployments configured the CRM through .env
    const envUrl = this.config.get<string>('leadApi.url');
    if (!this.crmCfg.url && envUrl) {
      this.crmCfg = { ...this.crmCfg, enabled: true, url: envUrl, headerName: this.config.get<string>('leadApi.authHeader') || 'X-API-Key' };
      this.crmKey = this.crmKey || this.config.get<string>('leadApi.key') || '';
    }
  }

  crm() { return this.crmCfg.enabled && this.crmCfg.url ? this.crmCfg : null; }
  sheet() { return this.sheetCfg.enabled && this.sheetCfg.url ? this.sheetCfg : null; }

  status() {
    return {
      crm: { ...this.crmCfg, keySet: !!this.crmKey, keyHint: this.crmKey ? `••••${this.crmKey.slice(-4)}` : '' },
      sheet: this.sheetCfg,
      fields: LEAD_FIELDS,
    };
  }

  async update(body: { crm?: Partial<CrmConfig> & { key?: string }; sheet?: Partial<SheetConfig> }) {
    const url = (u: string | undefined, what: string) => {
      const v = (u ?? '').trim();
      if (v && !/^https?:\/\/[^\s]+$/i.test(v)) throw new BadRequestException(`${what}: đường dẫn phải bắt đầu bằng http:// hoặc https://`);
      return v;
    };
    if (body.crm) {
      const { key, ...c } = body.crm;
      const method = (c.method ?? this.crmCfg.method).toUpperCase() as CrmConfig['method'];
      if (!['POST', 'PUT', 'PATCH'].includes(method)) throw new BadRequestException('Phương thức phải là POST, PUT hoặc PATCH');
      const headerName = (c.headerName ?? this.crmCfg.headerName).trim();
      if (headerName && !/^[A-Za-z0-9-]+$/.test(headerName)) throw new BadRequestException('Tên header chỉ gồm chữ, số và dấu -');
      const fieldMap = { ...this.crmCfg.fieldMap };
      for (const f of LEAD_FIELDS) if (c.fieldMap?.[f] !== undefined) fieldMap[f] = String(c.fieldMap[f]).trim();
      this.crmCfg = {
        enabled: c.enabled ?? this.crmCfg.enabled, url: c.url !== undefined ? url(c.url, 'CRM') : this.crmCfg.url, method, headerName, fieldMap,
      };
      await this.settings.save({ key: CRM_KEY, value: this.crmCfg });
      if (key !== undefined) {
        this.crmKey = key.trim();
        await this.settings.save({ key: CRM_SECRET, value: this.crmKey ? encrypt(this.crmKey, this.encKey) : '' });
      }
    }
    if (body.sheet) {
      this.sheetCfg = { enabled: body.sheet.enabled ?? this.sheetCfg.enabled, url: body.sheet.url !== undefined ? url(body.sheet.url, 'Google Sheet') : this.sheetCfg.url };
      await this.settings.save({ key: SHEET_KEY, value: this.sheetCfg });
    }
    return this.status();
  }

  /** The lead as flat text fields (what the CRM / sheet receives before renaming). */
  async record(l: Lead): Promise<LeadRecord> {
    const [page, owner, conv] = await Promise.all([
      l.pageId ? this.pages.findOneBy({ id: l.pageId }) : null,
      l.ownerId ? this.users.findOneBy({ id: l.ownerId }) : null,
      l.conversationId ? this.convs.findOne({ where: { id: l.conversationId }, relations: { labels: true } }) : null,
    ]);
    return {
      name: l.name || '', phone: l.phone, email: '', ownerEmail: owner?.email ?? '',
      address: l.address ?? '', need: l.need ?? '', status: 'Mới',
      source: [`Facebook${page ? ` - ${page.name}` : ''}`, l.source === 'AUTO' ? 'tự động' : 'nhập tay'].join(' · '),
      note: l.note ?? '', tags: (conv?.labels ?? []).map((x) => x.name).join(', '),
      createdAt: new Date(l.createdAt ?? Date.now()).toISOString(),
    };
  }

  sample(): LeadRecord {
    return {
      name: 'Khách thử nghiệm (gửi thử từ Hộp thư)', phone: '0900000000', email: '', ownerEmail: 'nhanvien@example.com',
      address: 'Quảng Trị', need: 'Gửi thử — có thể xoá', status: 'Mới', source: 'Facebook · gửi thử',
      note: 'Địa chỉ chi tiết: dữ liệu thử, không phải khách thật', tags: 'Thử nghiệm', createdAt: new Date().toISOString(),
    };
  }

  crmPayload(r: LeadRecord) {
    const out: Record<string, string> = {};
    for (const f of LEAD_FIELDS) { const k = this.crmCfg.fieldMap[f]; if (k) out[k] = r[f]; }
    return out;
  }

  private async send(url: string, method: string, headers: Record<string, string>, payload: unknown): Promise<SendResult> {
    const res = await fetch(url, {
      method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload),
      redirect: 'follow', signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.text()).slice(0, 1000);
    let id: string | undefined;
    try { const j = JSON.parse(body); id = j?.id ?? j?.data?.id; if (j?.ok === false || j?.success === false || j?.status === 'error') return { ok: false, status: res.status, body }; } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, body, id: id !== undefined ? String(id) : undefined };
  }

  async sendCrm(r: LeadRecord): Promise<SendResult> {
    const c = this.crmCfg;
    if (!c.url) throw new BadRequestException('Chưa nhập đường dẫn API của CRM');
    return this.send(c.url, c.method, this.crmKey && c.headerName ? { [c.headerName]: this.crmKey } : {}, this.crmPayload(r));
  }

  async sendSheet(r: LeadRecord): Promise<SendResult> {
    if (!this.sheetCfg.url) throw new BadRequestException('Chưa nhập đường dẫn Web App (Apps Script)');
    return this.send(this.sheetCfg.url, 'POST', {}, r);
  }
}

/* FR-6.12 */ @Roles('SUPER_ADMIN')
@Controller('settings/integrations')
export class IntegrationsController {
  constructor(private readonly svc: IntegrationsService) {}
  @Get() get() { return this.svc.status(); }
  @Put() put(@Body() body: Parameters<IntegrationsService['update']>[0]) { return this.svc.update(body); }
  /** Sends a clearly-marked sample customer with the saved settings (no duplicate check). */
  @Post('crm/test') async testCrm() {
    const r = this.svc.sample();
    return { payload: this.svc.crmPayload(r), ...(await this.svc.sendCrm(r).catch((e) => ({ ok: false, status: 0, body: String(e.message) }))) };
  }
  @Post('sheet/test') async testSheet() {
    const r = this.svc.sample();
    return { payload: r, ...(await this.svc.sendSheet(r).catch((e) => ({ ok: false, status: 0, body: String(e.message) }))) };
  }
}
