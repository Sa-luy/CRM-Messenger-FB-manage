export * from './user.entity';
export * from './page.entity';
export * from './contact.entity';
export * from './conversation.entity';
export * from './message.entity';
export * from './label.entity';
export * from './misc.entity';
export * from './lead.entity';
export * from './agent-stat.entity';
export * from './rating.entity';
export * from './alert.entity';
export * from './staff-chat.entity';

import { User } from './user.entity';
import { Page } from './page.entity';
import { Contact } from './contact.entity';
import { Conversation } from './conversation.entity';
import { Message } from './message.entity';
import { Label } from './label.entity';
import { AuditLog, LeadExtraction, Note, QuickReply, Setting } from './misc.entity';
import { Lead } from './lead.entity';
import { AgentDailyStat } from './agent-stat.entity';
import { RatingCriterion, RatingScore } from './rating.entity';
import { Alert, DailyReport } from './alert.entity';
import { StaffChatRead, StaffMessage } from './staff-chat.entity';

export const ALL_ENTITIES = [User, Page, Contact, Conversation, Message, Label, Note, QuickReply, Setting, AuditLog, LeadExtraction, Lead, AgentDailyStat, RatingCriterion, RatingScore, Alert, DailyReport, StaffMessage, StaffChatRead];
