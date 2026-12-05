import { Column, Entity, PrimaryColumn } from 'typeorm';

/** spec: FR-10.1 — per-agent, per-day counters used by the scoring module. `day` = YYYY-MM-DD (Asia/Ho_Chi_Minh). */
@Entity('agent_daily_stats')
export class AgentDailyStat {
  @PrimaryColumn({ type: 'varchar' }) userId: string;
  @PrimaryColumn({ type: 'varchar', length: 10 }) day: string;
  @Column({ type: 'integer', default: 0 }) onlineSeconds: number;
  @Column({ type: 'integer', default: 0 }) replyCount: number;
  @Column({ type: 'integer', default: 0 }) replySecondsSum: number;
  /** FR-6.7 — online seconds per hour of day (24 entries, VN time). */
  @Column({ type: 'simple-json', nullable: true }) hours: number[] | null;
}
