import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { NewMessage, NewMessageEvent } from 'telegram/events';
import { computeCheck } from 'telegram/Password';
import { CustomFile } from 'telegram/client/uploads';
import { returnBigInt } from 'telegram/Helpers';
import { LogLevel } from 'telegram/extensions/Logger';

/**
 * spec: FR-9.5 — one sale's personal Telegram account (MTProto user API, GramJS). Everything Telegram-specific is behind
 * these interfaces so the rest of the server (and the fake used by telegram-smoke.mjs, TELEGRAM_FAKE=1) never touches GramJS.
 */
export interface TgIncomingFile { type: 'image' | 'video' | 'audio' | 'file'; name: string; mime: string; size: number; download(): Promise<Buffer> }
export interface TgIncoming {
  chatId: string; msgId: number; out: boolean; date: number; text: string;
  /** who wrote it (a group member) */
  senderName?: string;
  files: TgIncomingFile[];
}
export interface TgGroup { id: string; title: string; members?: number }
export interface TgOutFile { buffer: Buffer; name: string; mime: string; type: 'image' | 'video' | 'audio' | 'file' }

export interface TgDriver {
  me(): { id: string; name: string; phone?: string };
  /** groups (and supergroups) the account is in — the sale picks which ones come to the inbox */
  groups(): Promise<TgGroup[]>;
  sendText(chatId: string, text: string): Promise<number>;
  sendFile(chatId: string, file: TgOutFile): Promise<number>;
  typing(chatId: string): Promise<void>;
  chatInfo(chatId: string): Promise<{ title: string; photo?: Buffer }>;
  onMessage(cb: (m: TgIncoming) => void): void;
  /** throws when the session no longer works (logged out from Telegram → Settings → Devices) */
  check(): Promise<void>;
  session(): string;
  close(logOut?: boolean): Promise<void>;
}

export type TgLoginStep = 'password' | 'done';
export interface TgLogin {
  code(code: string): Promise<TgLoginStep>;
  password(password: string): Promise<TgLoginStep>;
  /** after 'done' */
  driver(): Promise<TgDriver>;
  cancel(): Promise<void>;
}
export interface TgDriverFactory {
  startLogin(phone: string): Promise<TgLogin>;
  restore(session: string): Promise<TgDriver>;
}
export interface TgApiCreds { apiId: number; apiHash: string }

/** Telegram's error codes → what the sale should do. */
export function tgErrorText(e: any): string {
  const code = String(e?.errorMessage ?? e?.message ?? e);
  const map: Record<string, string> = {
    PHONE_NUMBER_INVALID: 'Số điện thoại không hợp lệ (nhập dạng +84…)',
    PHONE_NUMBER_BANNED: 'Số này đã bị Telegram khoá',
    PHONE_CODE_INVALID: 'Mã xác nhận không đúng',
    PHONE_CODE_EXPIRED: 'Mã xác nhận đã hết hạn — gửi lại mã',
    PASSWORD_HASH_INVALID: 'Mật khẩu xác minh 2 bước không đúng',
    API_ID_INVALID: 'API ID / API hash không đúng — Super Admin kiểm tra lại ở Quản trị',
    AUTH_KEY_UNREGISTERED: 'Phiên đã bị đăng xuất trên Telegram — kết nối lại',
    SESSION_REVOKED: 'Phiên đã bị đăng xuất trên Telegram — kết nối lại',
    USER_DEACTIVATED: 'Tài khoản Telegram đã bị vô hiệu hoá',
    SIGN_UP_REQUIRED: 'Số này chưa có tài khoản Telegram',
  };
  if (code.startsWith('FLOOD_WAIT')) return `Telegram yêu cầu chờ ${e?.seconds ?? ''} giây rồi thử lại`;
  return map[code] ?? `Telegram: ${code}`;
}

const nameOf = (u: any) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.title || (u?.username ? `@${u.username}` : '');

// ---------------------------------------------------------------- GramJS

class GramDriver implements TgDriver {
  private user!: Api.User;
  constructor(private readonly c: TelegramClient) {}

  async init() {
    this.user = (await this.c.getMe()) as Api.User;
    await this.c.getDialogs({ limit: 300 }).catch(() => undefined); // fills the entity cache so group ids resolve
    return this;
  }

  me() { return { id: String(this.user.id), name: nameOf(this.user) || String(this.user.id), phone: this.user.phone ? `+${this.user.phone}` : undefined }; }

  async groups() {
    const ds = await this.c.getDialogs({ limit: 500 });
    return ds.filter((d) => d.isGroup && d.id).map((d) => ({ id: String(d.id), title: d.title ?? d.name ?? '', members: (d.entity as any)?.participantsCount ?? undefined }));
  }

  private peer(chatId: string) { return returnBigInt(chatId); }

  async sendText(chatId: string, text: string) {
    return (await this.c.sendMessage(this.peer(chatId), { message: text })).id;
  }

  async sendFile(chatId: string, f: TgOutFile) {
    const m = await this.c.sendFile(this.peer(chatId), {
      file: new CustomFile(f.name, f.buffer.length, '', f.buffer), forceDocument: f.type === 'file', workers: 1,
    });
    return m.id;
  }

  async typing(chatId: string) {
    await this.c.invoke(new Api.messages.SetTyping({ peer: await this.c.getInputEntity(this.peer(chatId)), action: new Api.SendMessageTypingAction() }));
  }

  async chatInfo(chatId: string) {
    const e: any = await this.c.getEntity(this.peer(chatId));
    const p = await this.c.downloadProfilePhoto(e, { isBig: false }).catch(() => undefined);
    return { title: nameOf(e), photo: Buffer.isBuffer(p) && p.length ? p : undefined };
  }

  onMessage(cb: (m: TgIncoming) => void) {
    this.c.addEventHandler(async (ev: NewMessageEvent) => {
      const m = ev.message;
      if (!m?.chatId) return;
      const sender: any = m.out ? null : await m.getSender().catch(() => null);
      cb({ chatId: String(m.chatId), msgId: m.id, out: !!m.out, date: m.date, text: this.text(m), senderName: sender ? nameOf(sender) : undefined, files: this.files(m) });
    }, new NewMessage({}));
  }

  private text(m: Api.Message) {
    const parts = [m.message ?? ''];
    const media: any = m.media;
    if (media instanceof Api.MessageMediaGeo && media.geo instanceof Api.GeoPoint) parts.push(`📍 Vị trí: https://maps.google.com/?q=${media.geo.lat},${media.geo.long}`);
    if (media instanceof Api.MessageMediaContact) parts.push(`👤 ${nameOf(media)}: ${media.phoneNumber}`);
    if (media instanceof Api.MessageMediaPoll) parts.push(`📊 Bình chọn: ${(media.poll.question as any)?.text ?? media.poll.question}`);
    if (m.sticker && (m.file?.mimeType ?? '') !== 'image/webp') parts.push(m.file?.emoji ?? '[Sticker]');
    return parts.filter(Boolean).join('\n').trim();
  }

  private files(m: Api.Message): TgIncomingFile[] {
    if (!m.media || m.media instanceof Api.MessageMediaWebPage) return [];
    const dl = async () => { const b = await this.c.downloadMedia(m, {}); if (!Buffer.isBuffer(b)) throw new Error('empty'); return b; };
    const size = Number(m.file?.size ?? 0);
    if (m.photo) return [{ type: 'image', name: 'anh.jpg', mime: 'image/jpeg', size, download: dl }];
    if (!m.document) return [];
    const mime = m.file?.mimeType ?? 'application/octet-stream';
    if (m.sticker) return mime === 'image/webp' ? [{ type: 'image', name: 'sticker.webp', mime, size, download: dl }] : [];
    const type = m.voice || mime.startsWith('audio/') ? 'audio' : m.video || mime.startsWith('video/') ? 'video' : mime.startsWith('image/') ? 'image' : 'file';
    return [{ type, name: m.file?.name || (m.voice ? 'ghi-am.ogg' : type === 'video' ? 'video.mp4' : 'tep'), mime, size, download: dl }];
  }

  async check() { await this.c.getMe(); }
  session() { return (this.c.session as StringSession).save(); }
  async close(logOut = false) {
    if (logOut) await this.c.invoke(new Api.auth.LogOut()).catch(() => undefined);
    await this.c.destroy().catch(() => undefined);
  }
}

export class GramFactory implements TgDriverFactory {
  constructor(private readonly creds: () => Promise<TgApiCreds | null>) {}

  private async client(session: string) {
    const cr = await this.creds();
    if (!cr) throw new Error('Super Admin chưa cài Telegram API ID / API hash (Quản trị → Fanpage & Zalo → Telegram)');
    const c = new TelegramClient(new StringSession(session), cr.apiId, cr.apiHash, {
      connectionRetries: 5, deviceModel: 'Hộp thư Fanpage', appVersion: '1.0', systemVersion: 'server',
    });
    c.setLogLevel(LogLevel.ERROR);
    await c.connect();
    return { c, cr };
  }

  async startLogin(phone: string): Promise<TgLogin> {
    const { c, cr } = await this.client('');
    let phoneCodeHash: string;
    try { ({ phoneCodeHash } = await c.sendCode({ apiId: cr.apiId, apiHash: cr.apiHash }, phone)); }
    catch (e) { await c.destroy().catch(() => undefined); throw new Error(tgErrorText(e)); }
    return {
      async code(code) {
        try {
          const r = await c.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash, phoneCode: code }));
          if (r instanceof Api.auth.AuthorizationSignUpRequired) throw Object.assign(new Error(), { errorMessage: 'SIGN_UP_REQUIRED' });
          return 'done';
        } catch (e: any) {
          if (e?.errorMessage === 'SESSION_PASSWORD_NEEDED') return 'password';
          throw new Error(tgErrorText(e));
        }
      },
      async password(password) {
        try {
          const p = await c.invoke(new Api.account.GetPassword());
          await c.invoke(new Api.auth.CheckPassword({ password: await computeCheck(p, password) }));
          return 'done';
        } catch (e) { throw new Error(tgErrorText(e)); }
      },
      driver: () => new GramDriver(c).init(),
      cancel: () => c.destroy().catch(() => undefined),
    };
  }

  async restore(session: string) {
    const { c } = await this.client(session);
    try { return await new GramDriver(c).init(); }
    catch (e) { await c.destroy().catch(() => undefined); throw new Error(tgErrorText(e)); }
  }
}

// ---------------------------------------------------------------- fake (TELEGRAM_FAKE=1, telegram-smoke.mjs)

/** Code 11111 for every phone; a phone ending in 9 also asks for the 2-step password "matkhau". */
export class FakeTelegram implements TgDriverFactory {
  readonly sent: { account: string; chatId: string; kind: 'text' | 'file'; text?: string; name?: string; msgId: number }[] = [];
  readonly drivers = new Map<string, FakeDriver>();
  readonly groupList: TgGroup[] = [
    { id: '-1001001', title: 'Nhóm Kho Hà Nội', members: 12 },
    { id: '-1001002', title: 'Nhóm Kỹ thuật', members: 8 },
    { id: '-1001003', title: 'Gia đình', members: 5 },
  ];
  nextId = 9000;

  async startLogin(phone: string): Promise<TgLogin> {
    if (!/^\+?\d{9,15}$/.test(phone)) throw new Error(tgErrorText({ errorMessage: 'PHONE_NUMBER_INVALID' }));
    let step: 'code' | 'password' | 'done' = 'code';
    return {
      code: async (code) => {
        if (code !== '11111') throw new Error(tgErrorText({ errorMessage: 'PHONE_CODE_INVALID' }));
        step = phone.endsWith('9') ? 'password' : 'done';
        return step;
      },
      password: async (pw) => {
        if (step !== 'password' || pw !== 'matkhau') throw new Error(tgErrorText({ errorMessage: 'PASSWORD_HASH_INVALID' }));
        return (step = 'done');
      },
      driver: async () => {
        if (step !== 'done') throw new Error('Chưa đăng nhập xong');
        return this.restore(`fake:${phone.replace(/\D/g, '')}`);
      },
      cancel: async () => undefined,
    };
  }

  async restore(session: string) {
    if (!session.startsWith('fake:')) throw new Error(tgErrorText({ errorMessage: 'AUTH_KEY_UNREGISTERED' }));
    const id = session.slice(5);
    const d = new FakeDriver(this, id);
    this.drivers.set(id, d);
    return d;
  }
}

class FakeDriver implements TgDriver {
  cb?: (m: TgIncoming) => void;
  revoked = false;
  constructor(private readonly t: FakeTelegram, readonly id: string) {}
  me() { return { id: this.id, name: `Sale TG ${this.id.slice(-3)}`, phone: `+${this.id}` }; }
  async groups() { return this.t.groupList; }
  async sendText(chatId: string, text: string) { const msgId = this.t.nextId++; this.t.sent.push({ account: this.id, chatId, kind: 'text', text, msgId }); return msgId; }
  async sendFile(chatId: string, f: TgOutFile) { const msgId = this.t.nextId++; this.t.sent.push({ account: this.id, chatId, kind: 'file', name: f.name, msgId }); return msgId; }
  async typing() { /* nothing */ }
  async chatInfo(chatId: string) { return { title: this.t.groupList.find((g) => g.id === chatId)?.title ?? `Chat ${chatId}` }; }
  onMessage(cb: (m: TgIncoming) => void) { this.cb = cb; }
  async check() { if (this.revoked) throw new Error(tgErrorText({ errorMessage: 'AUTH_KEY_UNREGISTERED' })); }
  session() { return `fake:${this.id}`; }
  async close() { this.t.drivers.delete(this.id); }
}
