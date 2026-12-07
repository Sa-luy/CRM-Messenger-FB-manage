import { Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Page, ChannelType } from './page.entity';

/** Placeholder name until the real one is known (FR-2.13). */
export const DEFAULT_CONTACT_NAME = 'Khách hàng';

@Entity('contacts')
@Index(['pageId', 'externalId'], { unique: true })
export class Contact {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() pageId: string;
  @ManyToOne(() => Page, { onDelete: 'CASCADE' }) page: Page;
  @Column({ type: 'varchar', default: 'MESSENGER' }) channel: ChannelType;
  @Column() externalId: string;
  @Column({ default: DEFAULT_CONTACT_NAME }) name: string;
  @Column({ type: 'text', nullable: true }) avatarUrl: string | null;
  @Column({ type: 'varchar', nullable: true }) phone: string | null;
  @Column({ type: 'text', nullable: true }) address: string | null;
  /** For sticky routing (FR-4.2). */
  @Column({ type: 'varchar', nullable: true }) lastAssigneeId: string | null;
  @CreateDateColumn() createdAt: Date;
}
