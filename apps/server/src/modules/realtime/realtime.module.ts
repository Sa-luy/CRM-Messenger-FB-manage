import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Conversation, Message } from '../../database/entities';
import { PresenceModule } from '../presence/presence.module';
import { RealtimeGateway } from './realtime.gateway';

@Module({ imports: [TypeOrmModule.forFeature([Conversation, Message]), PresenceModule], providers: [RealtimeGateway] })
export class RealtimeModule {}
