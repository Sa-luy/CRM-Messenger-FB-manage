import { Controller, Get, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentDailyStat, Message } from '../../database/entities';
import { Roles } from '../../common/auth.decorators';
import { PresenceModule } from '../presence/presence.module';
import { ScoringService } from './scoring.service';

@Controller('scoring')
export class ScoringController {
  constructor(private readonly scoring: ScoringService) {}
  @Roles('ADMIN') @Get() list() { return this.scoring.list(); }
}

/** spec: FR-10 — agent system score; consumed by routing (FR-4.10). */
@Module({
  imports: [TypeOrmModule.forFeature([AgentDailyStat, Message]), PresenceModule],
  controllers: [ScoringController],
  providers: [ScoringService],
  exports: [ScoringService],
})
export class ScoringModule {}
