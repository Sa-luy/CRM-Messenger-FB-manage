import { Body, Controller, Get, HttpCode, Module, Param, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IsOptional, IsString } from 'class-validator';
import { StaffChatRead, StaffMessage, User } from '../../database/entities';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';
import { MAX_UPLOAD_BYTES } from '../media/media.service';
import { PresenceModule } from '../presence/presence.module';
import { StaffChatService, StaffUpload } from './staff-chat.service';

class SendDto { @IsOptional() @IsString() text?: string; }

/** spec: FR-6.15 — "Chat nội bộ". `:with` = 'team' or a colleague's user id. Every role. */
@Controller('staff-chat')
export class StaffChatController {
  constructor(private readonly svc: StaffChatService) {}

  @Get() overview(@CurrentUser() me: AuthUser) { return this.svc.overview(me.id); }
  @Get('unread') async unread(@CurrentUser() me: AuthUser) { return { total: await this.svc.totalUnread(me.id) }; }

  @Get(':with/messages') async history(@CurrentUser() me: AuthUser, @Param('with') withId: string, @Query('before') before?: string) {
    return this.svc.history(me.id, await this.svc.resolve(me.id, withId), before);
  }

  @Post(':with/messages')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  async send(@CurrentUser() me: AuthUser, @Param('with') withId: string, @Body() dto: SendDto, @UploadedFiles() files: StaffUpload[] = []) {
    return this.svc.send(me.id, await this.svc.resolve(me.id, withId), dto.text, files ?? []);
  }

  @Post(':with/read') @HttpCode(200) async read(@CurrentUser() me: AuthUser, @Param('with') withId: string) {
    return this.svc.markRead(me.id, await this.svc.resolve(me.id, withId));
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([StaffMessage, StaffChatRead, User]), PresenceModule],
  controllers: [StaffChatController],
  providers: [StaffChatService],
  exports: [StaffChatService],
})
export class StaffChatModule {}
