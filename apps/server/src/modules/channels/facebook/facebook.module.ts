import { Module } from '@nestjs/common';
import { FacebookAdapter } from './facebook.adapter';
import { FacebookWebhookController } from './webhook.controller';
import { ConversationsModule } from '../../conversations/conversations.module';

@Module({
  imports: [ConversationsModule],
  controllers: [FacebookWebhookController],
  providers: [FacebookAdapter],
  exports: [FacebookAdapter],
})
export class FacebookModule {}
