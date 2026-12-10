import { CommentPostsController, CommentPostsService } from './comment-posts';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Contact, Conversation, Label, Message, Note, Page } from '../../database/entities';
import { PagesModule } from '../pages/pages.module';
import { LabelsModule } from '../labels/labels.module';
import { RoutingModule } from '../routing/routing.module';
import { ConversationsService } from './conversations.service';
import { InboundService } from './inbound.service';
import { OutboundService } from './outbound.service';
import { ConversationsController } from './conversations.controller';
import { MessageSyncController, MessageSyncService } from './message-sync.service';
import { EraseService } from './erase.service';
import { TikTokCommentSync } from './tiktok-sync';
import { TikTokApiModule } from '../channels/tiktok/tiktok.api';
import { CommentSyncService, CommentsController, CommentsService } from './comments.service';

@Module({
  imports: [TypeOrmModule.forFeature([Contact, Conversation, Message, Note, Label, Page]), PagesModule, LabelsModule, RoutingModule, TikTokApiModule],
  controllers: [ConversationsController, MessageSyncController, CommentsController, CommentPostsController],
  providers: [ConversationsService, InboundService, OutboundService, MessageSyncService, CommentsService, CommentSyncService, CommentPostsService, EraseService, TikTokCommentSync],
  exports: [ConversationsService, InboundService, OutboundService, CommentsService],
})
export class ConversationsModule {}
