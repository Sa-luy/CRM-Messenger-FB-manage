import { Controller, ForbiddenException, Get, HttpCode, Logger, Post, Query, Req, Headers } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../../common/auth.decorators';
import { verifySignature } from './signature';
import { FacebookAdapter } from './facebook.adapter';
import { InboundService } from '../../conversations/inbound.service';
import { CommentsService } from '../../conversations/comments.service';
import { FacebookCredentialsService } from '../../settings/fb-credentials';

/** spec: FR-1.3, FR-1.4, FR-1.5 */
@Public()
@SkipThrottle()
@Controller('webhooks/facebook')
export class FacebookWebhookController {
  private readonly log = new Logger('FacebookWebhook');
  constructor(
    private readonly creds: FacebookCredentialsService,
    private readonly adapter: FacebookAdapter,
    private readonly inbound: InboundService,
    private readonly comments: CommentsService,
  ) {}

  @Get()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    if (mode === 'subscribe' && token && token === this.creds.verifyToken()) return challenge;
    throw new ForbiddenException();
  }

  @Post()
  @HttpCode(200)
  receive(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') sig: string) {
    if (!verifySignature(req.rawBody, sig, this.creds.appSecret())) {
      this.log.warn('Invalid webhook signature');
      throw new ForbiddenException();
    }
    const events = this.adapter.parseWebhook(req.body);
    const comments = this.adapter.parseComments(req.body); // FR-1.8
    // Answer Meta immediately; process asynchronously (FR-1.5).
    setImmediate(() => {
      this.inbound.handleMany(events).catch((e) => this.log.error(e?.stack ?? e));
      if (comments.length) this.comments.handleMany(comments).catch((e) => this.log.error(e?.stack ?? e));
    });
    return 'EVENT_RECEIVED';
  }
}
