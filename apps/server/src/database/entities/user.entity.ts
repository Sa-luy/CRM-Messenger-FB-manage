import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type UserRole = 'ADMIN' | 'AGENT';
export type AgentStatus = 'ONLINE' | 'BUSY' | 'AWAY' | 'OFFLINE';

/** FR-4.11 — effective auto-assign flag. */
export const receivesAutoAssign = (u: Pick<User, 'role' | 'autoAssign'>) => u.autoAssign ?? u.role === 'AGENT';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() name: string;
  @Column({ unique: true }) email: string;
  @Column({ select: false }) passwordHash: string;
  @Column({ type: 'varchar', default: 'AGENT' }) role: UserRole;
  @Column({ default: 5 }) maxConcurrent: number;
  @Column({ default: true }) isActive: boolean;
  /** FR-4.11 — receives auto-assigned conversations. null = role default (AGENT yes, ADMIN no). */
  @Column({ type: 'boolean', nullable: true }) autoAssign: boolean | null;
  /** Status the agent chose (FR-3.2). Effective status also depends on socket presence. */
  @Column({ type: 'varchar', default: 'OFFLINE' }) status: AgentStatus;
  @Column({ type: Date, nullable: true }) lastAssignedAt: Date | null;
  /** Profile: Telegram group/chat that receives "khách nhắn tin" alerts for this user's conversations. */
  @Column({ type: 'varchar', nullable: true }) telegramChatId: string | null;
  @Column({ default: false }) telegramEnabled: boolean;
  /** Profile: linked Facebook account (app-scoped user id) for "Đăng nhập bằng Facebook". */
  @Column({ type: 'varchar', nullable: true, unique: true }) facebookId: string | null;
  @Column({ type: 'varchar', nullable: true }) facebookName: string | null;
  @CreateDateColumn() createdAt: Date;
}
