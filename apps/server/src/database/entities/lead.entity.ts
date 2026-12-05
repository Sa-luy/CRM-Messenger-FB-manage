import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type LeadSource = 'AUTO' | 'MANUAL';
/** SKIPPED = not sent because this phone already went to the CRM / sheet (no duplicates). */
export type LeadPushStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

@Entity('leads')
export class Lead {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', nullable: true }) conversationId: string | null;
  @Column({ type: 'varchar', nullable: true }) contactId: string | null;
  @Column({ type: 'varchar', nullable: true }) pageId: string | null;
  @Column({ default: '' }) name: string;
  @Index() @Column() phone: string;
  @Column({ type: 'text', nullable: true }) address: string | null;
  @Column({ type: 'text', nullable: true }) need: string | null;
  @Column({ type: 'text', nullable: true }) note: string | null;
  @Column({ type: 'varchar' }) source: LeadSource;
  @Column({ type: 'varchar', nullable: true }) createdById: string | null;
  @Column({ type: 'varchar', nullable: true }) ownerId: string | null;
  @Column({ type: 'varchar', default: 'PENDING' }) pushStatus: LeadPushStatus;
  @Column({ default: 0 }) pushAttempts: number;
  @Column({ type: Date, nullable: true }) nextAttemptAt: Date | null;
  @Column({ type: 'text', nullable: true }) lastError: string | null;
  @Column({ type: 'varchar', nullable: true }) externalRef: string | null;
  /** When this lead reached the CRM (kept across later edits so the phone is never pushed twice). */
  @Column({ type: Date, nullable: true }) crmSentAt: Date | null;
  /** Google Sheet row (FR-5.8): same states as pushStatus. */
  @Column({ type: 'varchar', default: 'PENDING' }) sheetStatus: LeadPushStatus;
  @Column({ default: 0 }) sheetAttempts: number;
  @Column({ type: Date, nullable: true }) sheetNextAt: Date | null;
  @Column({ type: 'text', nullable: true }) sheetError: string | null;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}
