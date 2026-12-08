import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type ChannelType = 'MESSENGER' | 'INSTAGRAM' | 'TIKTOK' | 'ZALO';

@Entity('pages')
export class Page {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', default: 'MESSENGER' }) channel: ChannelType;
  @Column({ unique: true }) externalId: string;
  @Column() name: string;
  @Column({ type: 'text', nullable: true }) pictureUrl: string | null;
  @Column({ type: 'text', select: false }) accessTokenEnc: string;
  @Column({ default: true }) isActive: boolean;
  /** FR-9.4 — Zalo cá nhân: the sale whose personal Zalo this is; every conversation on it belongs to them. */
  @Column({ type: 'varchar', nullable: true }) ownerUserId: string | null;
  /** FR-9.4 — live state of the Zalo Web session (null for Facebook pages). */
  @Column({ type: Boolean, nullable: true }) linkConnected: boolean | null;
  @Column({ type: 'text', nullable: true }) linkNote: string | null;
  @Column({ type: Date, nullable: true }) linkChangedAt: Date | null;
  @CreateDateColumn() createdAt: Date;
}
