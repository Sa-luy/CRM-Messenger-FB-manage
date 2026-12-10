import { BadRequestException, Body, Controller, Get, Injectable, Logger, Module, OnModuleInit, Put } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Conversation, Message, Setting, User } from '../../database/entities';
import { Events, MessageReceivedEvent } from '../../common/events';
import { Roles } from '../../common/auth.decorators';
import { decrypt, encrypt } from '../../common/crypto.util';

const TOKEN_KEY = 'secret.telegram.botToken';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/**
 * Profile → Telegram: when a customer messages a conversation assigned to a user who turned alerts on,
 * the company bot posts to that user's Telegram group. The bot token is set once by an admin (encrypted).
 */
@Injectable()
export class TelegramService implements OnModuleInit {
  private readonly log = new Logger('Telegram');
  private token = '';
  private botName = '';

  constructor(
    @InjectRepository(Setting) private readonly settings: Repository<Setting>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    private readonly config: ConfigService,
  ) {}

  private get encKey() { return this.config.get<string>('encryptionKey') ?? ''; }

  async onModuleInit() {
    const row = await this.settings.findOneBy({ key: TOKEN_KEY });
    if (row?.value) { try { this.token = decrypt(String(row.value), this.encKey); } catch { this.token = ''; } }
    if (this.token) this.api<{ username: string }>('getMe').then((m) => { this.botName = m.username; }).catch(() => undefined);
  }

  status() { return { set: !!this.token, hint: this.token ? `••••${this.token.slice(-4)}` : '', botName: this.botName }; }

  async setToken(token: string) {
    const t = token.trim();
    if (t) {
      if (!/^\d+:[\w-]{30,}$/.test(t)) throw new BadRequestException('Bot token dạng 123456789:AAH… (lấy từ @BotFather)');
      const me = await this.api<{ username: string }>('getMe', undefined, t).catch((e) => { throw new BadRequestException(`Token không dùng được: ${e.message}`); });
      this.botName = me.username;
    } else this.botName = '';
    this.token = t;
    await this.settings.save({ key: TOKEN_KEY, value: t ? encrypt(t, this.encKey) : '' });
    return this.status();
  }

  private async api<T>(method: string, body?: unknown, token = this.token): Promise<T> {
    if (!token) throw new Error('Quản trị viên chưa cài Telegram bot token');
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(15_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.description ?? `HTTP ${res.status}`);
    return j.result as T;
  }

  send(chatId: string, html: string) {
    return this.api('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true });
  }

  @OnEvent(Events.MESSAGE_RECEIVED, { async: true })
  async onMessage(e: MessageReceivedEvent) {
    if (!this.token) return;
    try {
      let conv = await this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true, page: true } });
      if (conv && !conv.assigneeId) { await sleep(2000); conv = await this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true, page: true } }); }
      if (!conv?.assigneeId || conv.channel === 'TELEGRAM') return; // FR-9.5 the inbox's own Telegram chats: no alert
      const user = await this.users.findOneBy({ id: conv.assigneeId });
      if (!user?.telegramEnabled || !user.telegramChatId) return;
      const msg = await this.messages.findOneBy({ id: e.messageId });
      const url = `${(this.config.get<string>('publicUrl') ?? '').replace(/\/$/, '')}/inbox/${conv.id}`;
      const text = msg?.text?.trim() || (msg?.attachments?.length ? '[Tệp đính kèm]' : '');
      await this.send(user.telegramChatId, [
        `💬 <b>${esc(conv.contact?.name || 'Khách hàng')}</b>${e.isNewConversation ? ' (khách mới)' : ''} nhắn tin`,
        conv.page ? `📄 ${esc(conv.page.name)}` : '',
        text ? `\n${esc(text.slice(0, 500))}` : '',
        `\n<a href="${url}">Mở hội thoại</a>`,
      ].filter(Boolean).join('\n'));
    } catch (err) {
      this.log.warn(`telegram alert failed: ${err.message}`);
    }
  }
}

/* FR-6.12 */ @Roles('SUPER_ADMIN')
@Controller('settings/telegram')
export class TelegramSettingsController {
  constructor(private readonly tg: TelegramService) {}
  @Get() get() { return this.tg.status(); }
  @Put() put(@Body() body: { botToken?: string }) { return this.tg.setToken(String(body.botToken ?? '')); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Setting, User, Conversation, Message])],
  controllers: [TelegramSettingsController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class NotifyModule {}
