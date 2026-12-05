import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('notes')
export class Note {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column() conversationId: string;
  @Column() authorId: string;
  @Column() authorName: string;
  @Column({ type: 'text' }) text: string;
  @CreateDateColumn() createdAt: Date;
}

/** spec: FR-2.10 — ownerId null = shared template (admins manage); otherwise a sale's own template. */
@Entity('quick_replies')
@Index(['ownerId', 'shortcut'])
export class QuickReply {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() shortcut: string;
  @Column({ type: 'text' }) text: string;
  @Column({ type: 'varchar', nullable: true }) ownerId: string | null;
}

@Entity('settings')
export class Setting {
  @PrimaryColumn() key: string;
  @Column({ type: 'simple-json' }) value: unknown;
}

@Entity('audit_logs')
export class AuditLog {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', nullable: true }) actorId: string | null;
  @Column() action: string;
  @Column() entity: string;
  @Column({ type: 'varchar', nullable: true }) entityId: string | null;
  @Column({ type: 'simple-json', nullable: true }) data: unknown;
  @CreateDateColumn() createdAt: Date;
}

@Entity('lead_extractions')
export class LeadExtraction {
  @PrimaryColumn() conversationId: string;
  @Column({ type: 'varchar', nullable: true }) phone: string | null;
  /** FR-6.7 — when a phone was first captured and who was handling the conversation then. */
  @Column({ type: Date, nullable: true }) phoneAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) phoneAgentId: string | null;
  /** Province only (canonical name, for per-province stats). */
  @Column({ type: 'text', nullable: true }) address: string | null;
  /** Detailed address (số nhà, thôn, xã, huyện…) — copied into the lead note. */
  @Column({ type: 'text', nullable: true }) addressDetail: string | null;
  @Column({ type: 'text', nullable: true }) need: string | null;
  @UpdateDateColumn() updatedAt: Date;
}
