import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Contact, Conversation, Message, Setting, User } from '../../database/entities';
import { PresenceModule } from '../presence/presence.module';
import { ScoringModule } from '../scoring/scoring.module';
import { RoutingController, RoutingService } from './routing.service';

@Module({
  imports: [TypeOrmModule.forFeature([Conversation, Contact, User, Message, Setting]), PresenceModule, ScoringModule],
  controllers: [RoutingController],
  providers: [RoutingService],
  exports: [RoutingService],
})
export class RoutingModule {}
