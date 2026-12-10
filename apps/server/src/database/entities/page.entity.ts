import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** TELEGRAM (FR-9.5): a sale's personal Telegram account (chosen internal groups) — no customers, kept out of "Tất cả tin nhắn". */
export type ChannelType = 'MESSENGER' | 'INSTAGRAM' | 'TIKTOK' | 'ZALO' | 'TELEGRAM';

@Entity('pages')
export class Page {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', default: 'MESSENGER' }) channel: ChannelType;
  @Column({ unique: true }) externalId: string;
  @Column() name: string;
  @Column({ type: 'text', nullable: true }) pictureUrl: string | null;
  @Column({ type: 'text', select: false }) accessTokenEnc: string;
  @Column({ default: true }) isActive: boolean;
  /** FR-9.4 / FR-9.5 — the sale whose personal Zalo / Telegram account this is; every conversation on it belongs to them. */
  @Column({ type: 'varchar', nullable: true }) ownerUserId: string | null;
  /** FR-9.4 — live state of the Zalo Web session; FR-9.5 — of the Telegram session (null for Facebook pages). */
  @Column({ type: Boolean, nullable: true }) linkConnected: boolean | null;
  @Column({ type: 'text', nullable: true }) linkNote: string | null;
  @Column({ type: Date, nullable: true }) linkChangedAt: Date | null;
  /** FR-9.5 — Telegram cá nhân: the group chat ids the sale chose to bring into the inbox (others are ignored). */
  @Column({ type: 'simple-json', nullable: true }) chatIds: string[] | null;
  @CreateDateColumn() createdAt: Date;
}
