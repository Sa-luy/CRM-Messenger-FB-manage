import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IsIn } from 'class-validator';
import { Conversation, User } from '../../database/entities';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { PresenceService } from './presence.service';

class StatusDto { @IsIn(['ONLINE', 'BUSY', 'AWAY']) status: 'ONLINE' | 'BUSY' | 'AWAY'; }
class AdminStatusDto { @IsIn(['ONLINE', 'BUSY', 'AWAY', 'OFFLINE']) status: 'ONLINE' | 'BUSY' | 'AWAY' | 'OFFLINE'; }

@Controller()
export class PresenceController {
  constructor(private readonly presence: PresenceService) {}
  @Get('presence') list() { return this.presence.list(); }
  @Get('me') async me(@CurrentUser() me: AuthUser) { return (await this.presence.list()).find((u) => u.id === me.id) ?? me; }
  /** Explicit logout → OFFLINE immediately (FR-3.4). */
  @Post('me/logout') @HttpCode(200) logout(@CurrentUser() me: AuthUser) { return this.presence.setStatus(me.id, 'OFFLINE'); }
  /** Admin sets a staff member's status (e.g. "Vắng mặt" so no new customers go to them). */
  @Roles('ADMIN') @Patch('presence/:id/status')
  setFor(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminStatusDto) { return this.presence.setStatus(id, dto.status); }
  @Patch('me/status') set(@CurrentUser() me: AuthUser, @Body() dto: StatusDto) { return this.presence.setStatus(me.id, dto.status); }
}

@Module({
  imports: [TypeOrmModule.forFeature([User, Conversation])],
  controllers: [PresenceController],
  providers: [PresenceService],
  exports: [PresenceService],
})
export class PresenceModule {}
