import * as path from 'path';
import * as fs from 'fs';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { configuration } from './config/configuration';
import { ALL_ENTITIES } from './database/entities';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { AuditModule } from './modules/audit/audit.service';
import { SettingsModule } from './modules/settings/settings.service';
import { ChannelsCoreModule } from './modules/channels/core/channels-core.module';
import { GraphModule } from './modules/channels/facebook/graph.module';
import { FacebookModule } from './modules/channels/facebook/facebook.module';
import { TikTokModule } from './modules/channels/tiktok/tiktok.adapter';
import { ZaloModule } from './modules/channels/zalo/zalo.module';
import { TelegramChannelModule } from './modules/channels/telegram/telegram.module';
import { PagesModule } from './modules/pages/pages.module';
import { MediaModule } from './modules/media/media.module';
import { LabelsModule } from './modules/labels/labels.module';
import { QuickRepliesModule } from './modules/quick-replies/quick-replies.module';
import { PresenceModule } from './modules/presence/presence.module';
import { RoutingModule } from './modules/routing/routing.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { LeadsModule } from './modules/leads/leads.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { StatsModule } from './modules/stats/stats.module';
import { ProfileModule } from './modules/profile/profile.module';
import { NotifyModule } from './modules/notify/telegram';
import { AlertsModule } from './modules/alerts/alerts.module';
import { DailyReportModule } from './modules/daily-report/daily-report.module';
import { StaffChatModule } from './modules/staff-chat/staff-chat.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (c: ConfigService) => {
        const db = c.get('db');
        if (db.type === 'postgres') {
          return { type: 'postgres', url: db.url, entities: ALL_ENTITIES, synchronize: db.sync };
        }
        fs.mkdirSync(path.dirname(path.resolve(db.sqlitePath)), { recursive: true });
        return { type: 'better-sqlite3', database: db.sqlitePath, entities: ALL_ENTITIES, synchronize: db.sync };
      },
    }),
    EventEmitterModule.forRoot({ wildcard: false }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    // core
    AuthModule, AuditModule, SettingsModule, MediaModule, ChannelsCoreModule, GraphModule,
    // features
    UsersModule, PagesModule, LabelsModule, QuickRepliesModule, PresenceModule, RoutingModule,
    ConversationsModule, FacebookModule, ZaloModule, TelegramChannelModule, TikTokModule, LeadsModule, RealtimeModule, StatsModule, NotifyModule, AlertsModule, DailyReportModule, ProfileModule, StaffChatModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
