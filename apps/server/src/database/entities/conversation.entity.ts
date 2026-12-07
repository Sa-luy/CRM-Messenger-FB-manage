import {
  Column, CreateDateColumn, Entity, Index, JoinTable, ManyToMany, ManyToOne, PrimaryGeneratedColumn,
} from 'typeorm';
import { Page, ChannelType } from './page.entity';
import { Contact } from './contact.entity';
import { User } from './user.entity';
import { Label } from './label.entity';

export type ConversationStatus = 'QUEUED' | 'OPEN' | 'DONE' | 'ARCHIVED' | 'SPAM';
export type ConversationType = 'DM' | 'COMMENT';

@Entity('conversations')
@Index(['status', 'lastMessageAt'])
@Index(['assigneeId', 'status'])
export class Conversation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() pageId: string;
  @ManyToOne(() => Page, { onDelete: 'CASCADE' }) page: Page;
  @Column() contactId: string;
  @ManyToOne(() => Contact, { onDelete: 'CASCADE' }) contact: Contact;
  @Column({ type: 'varchar', default: 'MESSENGER' }) channel: ChannelType;
  @Column({ type: 'varchar', default: 'DM' }) type: ConversationType;
  @Column({ type: 'varchar', default: 'QUEUED' }) status: ConversationStatus;
  @Column({ type: 'varchar', nullable: true }) assigneeId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) assignee: User | null;
  @Column({ type: Date, nullable: true }) queuedAt: Date | null;
  @Column({ default: false }) starred: boolean;
  @Column({ default: 0 }) unreadCount: number;
  @Column({ type: Date, nullable: true }) lastMessageAt: Date | null;
  @Column({ type: 'text', nullable: true }) lastMessagePreview: string | null;
  @Column({ default: false }) lastMessageFromPage: boolean;
  @Column({ type: Date, nullable: true }) lastCustomerMessageAt: Date | null;
  @Column({ default: false }) awaitingReply: boolean;
  /** FR-4.12 — the customer is waiting for a reply from the assigned sale (Meta AI / Business Suite replies do not count). */
  @Column({ default: false }) salePending: boolean;
  /** FR-2.17 — last customer message with negative words; shown to the sale until they mark it seen. */
  @Column({ type: Date, nullable: true }) negativeAt: Date | null;
  @Column({ type: 'text', nullable: true }) negativeWords: string | null;
  @Column({ type: 'text', nullable: true }) negativeText: string | null;
  @Column({ type: Date, nullable: true }) negativeSeenAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) adId: string | null;
  @Column({ type: 'text', nullable: true }) adTitle: string | null;
  /** FR-2.9 — the ad's picture (copied to our media store; Meta's link expires) and the post behind the ad. */
  @Column({ type: 'text', nullable: true }) adImage: string | null;
  @Column({ type: 'varchar', nullable: true }) adPostId: string | null;
  @Column({ type: Date, nullable: true }) adAt: Date | null;
  /**
   * FR-1.8 — Facebook comments. COMMENT conversation = one commenter on one post (postId); a DM opened by a private
   * reply keeps the comment it came from (origin*) and the post. linkedConversationId points across the two.
   */
  @Index() @Column({ type: 'varchar', nullable: true }) postId: string | null;
  @Column({ type: 'text', nullable: true }) postText: string | null;
  @Column({ type: 'text', nullable: true }) postImage: string | null;
  @Column({ type: 'text', nullable: true }) postUrl: string | null;
  @Column({ default: false }) postIsAd: boolean;
  @Column({ type: 'varchar', nullable: true }) originCommentId: string | null;
  @Column({ type: 'text', nullable: true }) originComment: string | null;
  @Column({ type: Date, nullable: true }) originAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) linkedConversationId: string | null;
  /** COMMENT: the commenter already got the automatic private message / public reply for this post (once each). */
  @Column({ type: Date, nullable: true }) privateRepliedAt: Date | null;
  @Column({ type: Date, nullable: true }) publicRepliedAt: Date | null;
  /** FR-1.8 — the automatic private message failed for a passing reason: next try at, tries so far. */
  @Column({ type: Date, nullable: true }) privateRetryAt: Date | null;
  @Column({ type: 'int', default: 0 }) privateRetries: number;
  @Column({ type: Date, nullable: true }) firstResponseAt: Date | null;
  /** FR-6.6 — set when marked DONE, cleared on reopen. */
  @Column({ type: Date, nullable: true }) closedAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) closedById: string | null;
  @ManyToMany(() => Label, { cascade: false })
  @JoinTable({ name: 'conversation_labels' })
  labels: Label[];
  @CreateDateColumn() createdAt: Date;
}
