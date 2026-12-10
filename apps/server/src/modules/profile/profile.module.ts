import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, Patch, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Events } from '../../common/events';
import { MediaService } from '../media/media.service';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { User } from '../../database/entities';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';
import { AuthService } from '../auth/auth.service';
import { NotifyModule, TelegramService } from '../notify/telegram';

class ProfileDto {
  @IsOptional() @IsString() @Length(1, 100) name?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(64) telegramChatId?: string;
  @IsOptional() @IsBoolean() telegramEnabled?: boolean;
}
const AVATAR_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

class PasswordDto {
  @IsString() current: string;
  @IsString() @Length(6, 128) next: string;
}

/** "Hồ sơ cá nhân": own name/email, Telegram alerts, linked Facebook, password. Every signed-in user. */
@Injectable()
export class ProfileService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly auth: AuthService,
    private readonly telegram: TelegramService,
    private readonly media: MediaService,
    private readonly events: EventEmitter2,
  ) {}

  async get(id: string) {
    const u = await this.users.findOneByOrFail({ id });
    return {
      id: u.id, name: u.name, email: u.email, role: u.role, avatarUrl: u.avatarUrl ?? null,
      telegramChatId: u.telegramChatId ?? '', telegramEnabled: u.telegramEnabled,
      telegramReady: this.telegram.status().set, telegramBot: this.telegram.status().botName,
      facebookLinked: !!u.facebookId, facebookName: u.facebookName ?? '',
    };
  }

  async update(id: string, dto: ProfileDto) {
    const patch: Partial<User> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase();
      const other = await this.users.createQueryBuilder('u').where('LOWER(u.email) = :e', { e: email }).andWhere('u.id != :id', { id }).getOne();
      if (other) throw new BadRequestException('Email này đã được dùng cho tài khoản khác');
      patch.email = email;
    }
    if (dto.telegramChatId !== undefined) {
      const v = dto.telegramChatId.trim();
      if (v && !/^-?\d{5,20}$/.test(v)) throw new BadRequestException('Telegram Group ID là số, ví dụ -1001234567890');
      patch.telegramChatId = v || null;
    }
    if (dto.telegramEnabled !== undefined) patch.telegramEnabled = dto.telegramEnabled;
    if (Object.keys(patch).length) await this.users.update({ id }, patch);
    if (patch.name !== undefined) this.events.emit(Events.USER_UPDATED, { userId: id });
    const u = await this.users.findOneByOrFail({ id });
    return { profile: await this.get(id), token: this.auth.issue(u) };
  }

  async changePassword(id: string, dto: PasswordDto) {
    const u = await this.users.createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id }).getOneOrFail();
    if (!(await bcrypt.compare(dto.current, u.passwordHash))) throw new BadRequestException('Mật khẩu hiện tại không đúng');
    await this.users.update({ id }, { passwordHash: await bcrypt.hash(dto.next, 10) });
    return { ok: true };
  }

  /** spec: FR-6.13 — personal settings, synced across the user's devices. Opaque to the server, size-capped. */
  async getPreferences(id: string) {
    const u = await this.users.createQueryBuilder('u').addSelect('u.preferences').where('u.id = :id', { id }).getOneOrFail();
    return { preferences: u.preferences ?? null };
  }

  async setPreferences(id: string, body: unknown) {
    const prefs = (body as { preferences?: unknown })?.preferences;
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw new BadRequestException('preferences phải là một object');
    if (JSON.stringify(prefs).length > 8000) throw new BadRequestException('Cài đặt quá lớn');
    await this.users.update({ id }, { preferences: prefs as Record<string, any> });
    return { ok: true };
  }

  /** spec: FR-6.14 — own profile picture. The browser crops it square and shrinks it; the server only checks type and size. */
  async setAvatar(id: string, file?: { buffer: Buffer; mimetype: string; size: number }) {
    if (!file?.buffer?.length) throw new BadRequestException('Chưa chọn ảnh');
    if (!AVATAR_MIME.includes(file.mimetype)) throw new BadRequestException('Chỉ nhận ảnh JPG, PNG, WEBP hoặc GIF');
    if (file.size > AVATAR_MAX_BYTES) throw new BadRequestException('Ảnh quá lớn (tối đa 2 MB)');
    const u = await this.users.findOneByOrFail({ id });
    const att = await this.media.save(file.buffer, file.mimetype, `avatar-${id}.${file.mimetype.split('/')[1]}`);
    await this.users.update({ id }, { avatarUrl: att.url });
    await this.media.remove(u.avatarUrl);
    this.events.emit(Events.USER_UPDATED, { userId: id });
    return { avatarUrl: att.url };
  }

  async removeAvatar(id: string) {
    const u = await this.users.findOneByOrFail({ id });
    if (u.avatarUrl) {
      await this.users.update({ id }, { avatarUrl: null });
      await this.media.remove(u.avatarUrl);
      this.events.emit(Events.USER_UPDATED, { userId: id });
    }
    return { avatarUrl: null };
  }

  async testTelegram(id: string) {
    const u = await this.users.findOneByOrFail({ id });
    if (!u.telegramChatId) throw new BadRequestException('Chưa nhập Telegram Group ID');
    try { await this.telegram.send(u.telegramChatId, `✅ Thử thông báo từ Hộp thư Fanpage cho <b>${u.name}</b>. Nhận được tin này là cài đặt đã đúng.`); }
    catch (e: any) { throw new BadRequestException(`Telegram báo lỗi: ${e.message}`); }
    return { ok: true };
  }
}

@Controller('me/profile')
export class ProfileController {
  constructor(private readonly svc: ProfileService) {}
  @Get() get(@CurrentUser() me: AuthUser) { return this.svc.get(me.id); }
  @Patch() update(@CurrentUser() me: AuthUser, @Body() dto: ProfileDto) { return this.svc.update(me.id, dto); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('password') @HttpCode(200)
  password(@CurrentUser() me: AuthUser, @Body() dto: PasswordDto) { return this.svc.changePassword(me.id, dto); }
  @Get('preferences') getPreferences(@CurrentUser() me: AuthUser) { return this.svc.getPreferences(me.id); }
  // raw object body (no DTO): ValidationPipe skips plain Object, the service checks shape and size
  @Put('preferences') setPreferences(@CurrentUser() me: AuthUser, @Body() body: object) { return this.svc.setPreferences(me.id, body); }
  // spec: FR-6.14 — every role sets its own picture
  @Post('avatar') @HttpCode(200) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: AVATAR_MAX_BYTES } }))
  setAvatar(@CurrentUser() me: AuthUser, @UploadedFile() file: { buffer: Buffer; mimetype: string; size: number }) { return this.svc.setAvatar(me.id, file); }
  @Delete('avatar') removeAvatar(@CurrentUser() me: AuthUser) { return this.svc.removeAvatar(me.id); }
  @Post('telegram/test') @HttpCode(200) testTelegram(@CurrentUser() me: AuthUser) { return this.svc.testTelegram(me.id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([User]), NotifyModule],
  controllers: [ProfileController],
  providers: [ProfileService],
})
export class ProfileModule {}
