import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Logger, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SkipThrottle } from '@nestjs/throttler';
import { Page, User } from '../../../database/entities';
import { AuthUser, CurrentUser, Public } from '../../../common/auth.decorators';
import { ConversationsModule } from '../../conversations/conversations.module';
import { ZaloAdapter, BridgeEvent } from './zalo.adapter';
import { ZaloBridgeClient } from './zalo-bridge.client';
import { ZaloService } from './zalo.service';

/** spec: FR-9.4 — events from apps/zalo-bridge (shared secret, no user session). */
@Public()
@SkipThrottle()
@Controller('channels/zalo')
export class ZaloEventsController {
  private readonly log = new Logger('ZaloEvents');
  constructor(private readonly bridge: ZaloBridgeClient, private readonly zalo: ZaloService) {}

  @Post('events')
  @HttpCode(200)
  receive(@Headers('x-bridge-secret') secret: string, @Body() body: BridgeEvent) {
    if (!this.bridge.verify(secret)) throw new ForbiddenException();
    // answer the bridge at once; it does not wait for routing / media
    setImmediate(() => this.zalo.onBridgeEvent(body).catch((e) => this.log.error(e?.stack ?? e)));
    return { ok: true };
  }
}

/** spec: FR-9.4 — connect / list / disconnect Zalo accounts (a sale: their own; an admin: all, incl. company numbers). */
@Controller('zalo/accounts')
export class ZaloAccountsController {
  constructor(private readonly zalo: ZaloService) {}

  @Get() list(@CurrentUser() u: AuthUser) { return this.zalo.list(u); }
  @Post('login') start(@CurrentUser() u: AuthUser, @Body() b: { ownerUserId?: string | null }) { return this.zalo.startLogin(u, b?.ownerUserId); }
  @Get('login/:id') poll(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.zalo.pollLogin(u, id); }
  @Post(':id/reconnect') reconnect(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.zalo.reconnect(u, id); }
  @Post(':id/owner') owner(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: { ownerUserId: string | null }) {
    return this.zalo.setOwner(u, id, b?.ownerUserId);
  }
  @Post(':id/replace') replace(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: { newId: string }) {
    return this.zalo.replace(u, id, b?.newId);
  }
  @Delete(':id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.zalo.remove(u, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Page, User]), ConversationsModule],
  controllers: [ZaloEventsController, ZaloAccountsController],
  providers: [ZaloBridgeClient, ZaloAdapter, ZaloService],
  exports: [ZaloService],
})
export class ZaloModule {}
