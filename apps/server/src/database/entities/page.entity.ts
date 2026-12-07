import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type ChannelType = 'MESSENGER' | 'INSTAGRAM' | 'TIKTOK';

@Entity('pages')
export class Page {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', default: 'MESSENGER' }) channel: ChannelType;
  @Column({ unique: true }) externalId: string;
  @Column() name: string;
  @Column({ type: 'text', nullable: true }) pictureUrl: string | null;
  @Column({ type: 'text', select: false }) accessTokenEnc: string;
  @Column({ default: true }) isActive: boolean;
  @CreateDateColumn() createdAt: Date;
}
