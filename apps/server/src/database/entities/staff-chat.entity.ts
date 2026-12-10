import { Column, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import type { Attachment } from './message.entity';

/**
 * spec: FR-6.15 — internal staff chat ("Chat nội bộ"). `channel` = 'team' (everyone) or
 * 'dm:<userIdA>:<userIdB>' with the two ids sorted, so a 1-1 chat has one stable key.
 */
@Entity('staff_messages')
@Index(['channel', 'createdAt'])
export class StaffMessage {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', length: 100 }) channel: string;
  @Index() @Column({ type: 'varchar' }) senderId: string;
  @Column({ type: 'text', nullable: true }) text: string | null;
  @Column({ type: 'simple-json', nullable: true }) attachments: Attachment[] | null;
  /** Set by the service (ms precision, same format as lastReadAt so the two compare reliably). */
  @Column({ type: Date }) createdAt: Date;
}

/** FR-6.15 — how far each user has read each channel (unread = newer messages from others). */
@Entity('staff_chat_reads')
export class StaffChatRead {
  @PrimaryColumn({ type: 'varchar' }) userId: string;
  @PrimaryColumn({ type: 'varchar', length: 100 }) channel: string;
  @Column({ type: Date }) lastReadAt: Date;
}
