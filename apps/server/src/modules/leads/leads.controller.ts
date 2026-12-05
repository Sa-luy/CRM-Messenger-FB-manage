import { Body, Controller, Get, Header, Param, Patch, Post, Query } from '@nestjs/common';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { LeadQuery, LeadsService } from './leads.service';
import { SuggestionService } from './suggestion.service';
import { ConversationsService } from '../conversations/conversations.service';
import { IntegrationsService } from './integrations.service';

class LeadDto {
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsString() name?: string;
  @IsString() phone: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() need?: string;
  @IsOptional() @IsString() note?: string;
}
class LeadPatchDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() need?: string;
  @IsOptional() @IsString() note?: string;
}

@Controller()
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly suggestions: SuggestionService,
    private readonly convs: ConversationsService,
    private readonly integrations: IntegrationsService,
  ) {}

  @Get('leads') async list(@CurrentUser() u: AuthUser, @Query() q: LeadQuery) {
    const crmOff = !this.integrations.crm();
    return (await this.leads.list(u, q)).map((l) => ({ ...l, crmOff }));
  }

  @Get('leads/export.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="leads.csv"')
  csv(@CurrentUser() u: AuthUser, @Query() q: LeadQuery) { return this.leads.csv(u, q); }

  /** FR-5.6 manual lead */
  @Post('leads') async create(@CurrentUser() u: AuthUser, @Body() d: LeadDto) {
    if (d.conversationId) await this.convs.getForUser(d.conversationId, u);
    return this.leads.upsert(d, 'MANUAL', u);
  }
  @Patch('leads/:id') update(@Param('id') id: string, @CurrentUser() u: AuthUser, @Body() d: LeadPatchDto) { return this.leads.update(id, d, u); }
  @Roles('ADMIN') @Post('leads/:id/in-crm') inCrm(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.leads.markInCrm(id, u); }
  @Post('leads/:id/push') push(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.leads.requeuePush(id, u); }

  @Get('conversations/:id/lead') async forConversation(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const r = await this.leads.forConversation(id, u);
    const crmOff = !this.integrations.crm();
    return { ...r, leads: r.leads.map((l) => ({ ...l, crmOff })) };
  }
  @Get('conversations/:id/suggestion') async suggestion(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.convs.getForUser(id, u);
    return { text: await this.suggestions.suggest(id) };
  }
}
