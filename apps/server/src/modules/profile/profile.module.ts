import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, Module, Patch, Post } from '@nestjs/common';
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
  ) {}

  async get(id: string) {
    const u = await this.users.findOneByOrFail({ id });
    return {
      id: u.id, name: u.name, email: u.email, role: u.role,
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
    const u = await this.users.findOneByOrFail({ id });
    return { profile: await this.get(id), token: this.auth.issue(u) };
  }

  async changePassword(id: string, dto: PasswordDto) {
    const u = await this.users.createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id }).getOneOrFail();
    if (!(await bcrypt.compare(dto.current, u.passwordHash))) throw new BadRequestException('Mật khẩu hiện tại không đúng');
    await this.users.update({ id }, { passwordHash: await bcrypt.hash(dto.next, 10) });
    return { ok: true };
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
  @Post('telegram/test') @HttpCode(200) testTelegram(@CurrentUser() me: AuthUser) { return this.svc.testTelegram(me.id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([User]), NotifyModule],
  controllers: [ProfileController],
  providers: [ProfileService],
})
export class ProfileModule {}
