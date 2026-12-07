import { Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Conversation } from './conversation.entity';

export type MessageDirection = 'IN' | 'OUT' | 'SYSTEM';
export type SenderType = 'CUSTOMER' | 'AGENT' | 'BOT' | 'SYSTEM';
export type MessageStatus = 'PENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'RECEIVED';
export interface Attachment { type: 'image' | 'video' | 'audio' | 'file'; url: string; mime?: string; name?: string; size?: number }

@Entity('messages')
@Index(['conversationId', 'createdAt'])
export class Message {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() conversationId: string;
  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' }) conversation: Conversation;
  @Column({ type: 'varchar', nullable: true, unique: true }) externalId: string | null;
  @Column({ type: 'varchar' }) direction: MessageDirection;
  @Column({ type: 'varchar' }) senderType: SenderType;
  @Column({ type: 'varchar', nullable: true }) senderUserId: string | null;
  @Column({ type: 'varchar', nullable: true }) senderName: string | null;
  @Column({ type: 'text', nullable: true }) text: string | null;
  @Column({ type: 'simple-json', nullable: true }) attachments: Attachment[] | null;
  @Column({ type: 'varchar', default: 'SENT' }) status: MessageStatus;
  @Column({ type: 'text', nullable: true }) error: string | null;
  /** FR-1.8 — comments: hidden on Facebook / the commenter got a private message for this comment / deleted by the customer. */
  @Column({ default: false }) hidden: boolean;
  @Column({ default: false }) privateReplied: boolean;
  @Column({ default: false }) deleted: boolean;
  /** FR-1.8 — comments: the Facebook id of the comment this one answers (null = top-level, or stored before this existed). */
  @Column({ type: 'varchar', nullable: true }) parentExternalId: string | null;
  @CreateDateColumn() createdAt: Date;
}
