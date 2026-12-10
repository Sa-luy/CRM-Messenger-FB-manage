import { Body, Controller, Delete, Get, Inject, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { SkipThrottle } from '@nestjs/throttler';
import { Page, Setting, User } from '../../../database/entities';
import { AuthUser, CurrentUser, Public, Roles } from '../../../common/auth.decorators';
import { ConversationsModule } from '../../conversations/conversations.module';
import { PagesModule } from '../../pages/pages.module';
import { TelegramAdapter, TelegramDrivers } from './telegram.adapter';
import { readTgCreds, TelegramAccountsService, TG_FACTORY } from './telegram.service';
import { FakeTelegram, GramFactory } from './tg-driver';

const FAKE = process.env.TELEGRAM_FAKE === '1';

/** spec: FR-9.5 — a sale links / manages their own Telegram account; admins only see who linked what. */
@Controller('telegram/accounts')
export class TelegramAccountsController {
  constructor(private readonly tg: TelegramAccountsService) {}

  @Get() mine(@CurrentUser() u: AuthUser) { return this.tg.mine(u); }
  @Get('all') all(@CurrentUser() u: AuthUser) { return this.tg.all(u); }
  @Post('login') start(@CurrentUser() u: AuthUser, @Body() b: { phone: string }) { return this.tg.startLogin(u, b?.phone); }
  @Post('login/:id/code') code(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: { code: string }) { return this.tg.submitCode(u, id, b?.code); }
  @Post('login/:id/password') password(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: { password: string }) {
    return this.tg.submitPassword(u, id, b?.password);
  }
  @Delete('login/:id') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tg.cancelLogin(u, id); }
  @Get(':id/groups') groups(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tg.groups(u, id); }
  @Put(':id/groups') setGroups(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: { chatIds: string[] }) {
    return this.tg.setGroups(u, id, b?.chatIds);
  }
  @Post(':id/reconnect') reconnect(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tg.reconnect(u, id); }
  @Delete(':id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tg.remove(u, id); }
}

/** spec: FR-9.5, FR-6.12 — Telegram API ID / hash (my.telegram.org): Super Admin only. */
@Roles('SUPER_ADMIN')
@Controller('settings/telegram-app')
export class TelegramAppSettingsController {
  constructor(private readonly tg: TelegramAccountsService) {}
  @Get() get() { return this.tg.credsStatus(); }
  @Put() put(@CurrentUser() u: AuthUser, @Body() b: { apiId?: unknown; apiHash?: unknown }) { return this.tg.setCreds(u, b?.apiId, b?.apiHash); }
}

/** TELEGRAM_FAKE=1 only (telegram-smoke.mjs): push messages from "Telegram" and read what was sent. */
@Public()
@SkipThrottle()
@Controller('dev/telegram-fake')
export class TelegramFakeController {
  constructor(@Inject(TG_FACTORY) private readonly fake: FakeTelegram) {}

  @Post('inject')
  inject(@Body() b: { account: string; chatId: string; text?: string; out?: boolean; senderName?: string; file?: { name: string; mime: string; base64: string }; msgId?: number }) {
    const d = this.fake.drivers.get(String(b.account));
    if (!d?.cb) throw new NotFoundException('no such fake account');
    const buf = b.file ? Buffer.from(b.file.base64, 'base64') : null;
    const msgId = b.msgId ?? this.fake.nextId++;
    d.cb({
      chatId: String(b.chatId), msgId, out: !!b.out, date: Math.floor(Date.now() / 1000), text: b.text ?? '', senderName: b.senderName,
      files: b.file && buf ? [{ type: b.file.mime.startsWith('image/') ? 'image' : 'file', name: b.file.name, mime: b.file.mime, size: buf.length, download: async () => buf }] : [],
    });
    return { ok: true, msgId };
  }
  @Post('sent') sent() { return this.fake.sent; }
  @Post('revoke') revoke(@Body() b: { account: string }) { const d = this.fake.drivers.get(String(b.account)); if (d) d.revoked = true; return { ok: !!d }; }
}

@Module({
  imports: [TypeOrmModule.forFeature([Page, User, Setting]), ConversationsModule, PagesModule],
  controllers: [TelegramAccountsController, TelegramAppSettingsController, ...(FAKE ? [TelegramFakeController] : [])],
  providers: [
    TelegramDrivers, TelegramAdapter, TelegramAccountsService,
    {
      provide: TG_FACTORY,
      // the real factory reads the API ID / hash the Super Admin saved, at each login / reconnect
      useFactory: (settings: Repository<Setting>, config: ConfigService) =>
        (FAKE ? new FakeTelegram() : new GramFactory(() => readTgCreds(settings, config.get<string>('encryptionKey') ?? ''))),
      inject: [getRepositoryToken(Setting), ConfigService],
    },
  ],
})
export class TelegramChannelModule {}
