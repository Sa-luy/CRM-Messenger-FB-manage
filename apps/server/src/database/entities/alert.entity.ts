import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

export type AlertKind = 'QUEUE' | 'BACKLOG' | 'WAIT' | 'REPORT' | 'ZALO';

/**
 * spec: FR-4.16 — an urgent notice. userId = the sale it is for; null = for every admin.
 * Delivered in the app (realtime + bell list); Telegram delivery is wired but switched off until the bot is set up.
 */
@Entity('alerts')
@Index(['userId', 'createdAt'])
export class Alert {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', nullable: true }) userId: string | null;
  @Column({ type: 'varchar' }) kind: AlertKind;
  @Column() title: string;
  @Column({ type: 'text' }) body: string;
  @Index() @Column({ type: 'varchar', nullable: true }) conversationId: string | null;
  @Column({ type: Date, nullable: true }) readAt: Date | null;
  @CreateDateColumn() createdAt: Date;
}

/** spec: FR-6.10 — the end-of-day fairness report, one per VN day. */
@Entity('daily_reports')
export class DailyReport {
  @PrimaryColumn() day: string;
  @Column({ type: 'varchar' }) mode: string;
  @Column({ type: 'simple-json' }) data: unknown;
  @Column({ type: 'text' }) text: string;
  @Column({ type: Date, nullable: true }) sentAt: Date | null;
  @CreateDateColumn() createdAt: Date;
}
