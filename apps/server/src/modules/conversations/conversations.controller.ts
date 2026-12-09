import { Body, Controller, Delete, Get, Param, Post, Put, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { IsArray, IsBoolean, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';
import { MAX_UPLOAD_BYTES } from '../media/media.service';
import { RoutingService } from '../routing/routing.service';
import { ConversationsService, ListQuery } from './conversations.service';
import { OutboundService, UploadedFile } from './outbound.service';
import { serializeConversation } from './conversation.serializer';
import { EraseService } from './erase.service';

class SendDto { @IsOptional() @IsString() text?: string; }
class StarDto { @IsBoolean() starred: boolean; }
class AssignDto { @IsUUID() userId: string; }
class LabelsDto { @IsArray() @IsString({ each: true }) labelIds: string[]; }
class NoteDto { @IsString() @MinLength(1) text: string; }

@Controller('conversations')
export class ConversationsController {
  constructor(
    private readonly convs: ConversationsService,
    private readonly outbound: OutboundService,
    private readonly routing: RoutingService,
    private readonly erase: EraseService,
  ) {}

  /** FR-2.18 — delete everything about this customer (admin only, checked in the service). */
  @Delete(':id/customer-data') eraseCustomer(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.erase.eraseCustomer(id, u); }

  @Get() list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) { return this.convs.list(u, q); }
  @Get('counts') counts(@CurrentUser() u: AuthUser) { return this.convs.counts(u); }
  @Get(':id') async get(@Param('id') id: string, @CurrentUser() u: AuthUser) { return serializeConversation(await this.convs.getForUser(id, u)); }
  @Get(':id/messages') messages(@Param('id') id: string, @CurrentUser() u: AuthUser, @Query('before') before?: string) {
    return this.convs.listMessages(id, u, before);
  }

  @Post(':id/messages')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  send(@Param('id') id: string, @CurrentUser() u: AuthUser, @Body() dto: SendDto, @UploadedFiles() files: UploadedFile[] = []) {
    return this.outbound.send(id, u, dto.text, files ?? []);
  }

  @Post(':id/messages/:mid/retry')
  retry(@Param('id') id: string, @Param('mid') mid: string, @CurrentUser() u: AuthUser) { return this.outbound.retry(id, mid, u); }

  @Post(':id/negative-seen') negativeSeen(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.negativeSeen(id, u); }
  @Post(':id/read') async read(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const r = await this.convs.markRead(id, u);
    if (r.changed) this.outbound.markSeen(id).catch(() => undefined);
    return r;
  }
  @Post(':id/unread') unread(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.markUnread(id, u); }
  @Post(':id/star') star(@Param('id') id: string, @CurrentUser() u: AuthUser, @Body() d: StarDto) { return this.convs.star(id, u, d.starred); }
  @Post(':id/done') done(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.setStatus(id, u, 'DONE'); }
  @Post(':id/reopen') reopen(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.setStatus(id, u, 'REOPEN'); }
  @Post(':id/archive') archive(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.setStatus(id, u, 'ARCHIVED'); }
  @Post(':id/spam') spam(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.setStatus(id, u, 'SPAM'); }

  @Post(':id/assign') async assign(@Param('id') id: string, @CurrentUser() u: AuthUser, @Body() d: AssignDto) {
    await this.routing.transfer(id, d.userId, u);
    return { ok: true };
  }
  @Post(':id/claim') async claim(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.convs.getForUser(id, u);
    await this.routing.claim(id, u);
    return { ok: true };
  }

  @Put(':id/labels') labels(@Param('id') id: string, @CurrentUser() u: AuthUser, @Body() d: LabelsDto) { return this.convs.setLabels(id, u, d.labelIds); }
  @Get(':id/notes') notes(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.convs.listNotes(id, u); }
  @Post(':id/notes') addNote(@Param('id') id: string, @CurrentUser() u: AuthUser, @Body() d: NoteDto) { return this.convs.addNote(id, u, d.text); }
}
