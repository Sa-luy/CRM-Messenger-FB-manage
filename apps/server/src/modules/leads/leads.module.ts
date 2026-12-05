import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Contact, Conversation, Lead, LeadExtraction, Message, Page, Setting, User } from '../../database/entities';
import { IntegrationsController, IntegrationsService } from './integrations.service';
import { ConversationsModule } from '../conversations/conversations.module';
import { LEAD_EXTRACTORS } from './extractors/lead-extractor';
import { PhoneExtractor } from './extractors/phone.extractor';
import { AddressExtractor } from './extractors/address.extractor';
import { NeedExtractor } from './extractors/need.extractor';
import { LeadsService } from './leads.service';
import { LeadPipelineService } from './lead-pipeline.service';
import { LeadPushService } from './lead-push.service';
import { SuggestionService } from './suggestion.service';
import { LeadsController } from './leads.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Lead, LeadExtraction, Conversation, Contact, Message, Page, User, Setting]), ConversationsModule],
  controllers: [LeadsController, IntegrationsController],
  providers: [
    // FR-5.10: add an AI extractor by appending it here.
    { provide: LEAD_EXTRACTORS, useFactory: () => [new PhoneExtractor(), new AddressExtractor(), new NeedExtractor()] },
    LeadsService, LeadPipelineService, LeadPushService, SuggestionService, IntegrationsService,
  ],
  exports: [LeadsService],
})
export class LeadsModule {}
