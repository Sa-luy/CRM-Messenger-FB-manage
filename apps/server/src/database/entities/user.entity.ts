import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'AGENT'; // FR-6.12
export type AgentStatus = 'ONLINE' | 'BUSY' | 'AWAY' | 'OFFLINE';

/** FR-4.11 — effective auto-assign flag. */
/** Given name ("Tên") for compact display: the stored one, else the last word of the full name. */
export const givenNameOf = (u: Pick<User, 'name' | 'givenName'>) => u.givenName?.trim() || u.name.trim().split(/\s+/).pop() || u.name;

export const receivesAutoAssign = (u: Pick<User, 'role' | 'autoAssign'>) => u.autoAssign ?? u.role === 'AGENT';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** Full display name = "familyName givenName". */
  @Column() name: string;
  /** spec: FR-6.1 — Họ / Tên kept apart so the inbox can show the given name only. Older accounts: null. */
  @Column({ type: 'varchar', nullable: true }) familyName: string | null;
  @Column({ type: 'varchar', nullable: true }) givenName: string | null;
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
  /** spec: FR-6.14 — profile picture chosen by the user (a /api/media/... url). null = letter avatar. */
  @Column({ type: 'varchar', nullable: true }) avatarUrl: string | null;
  /** spec: FR-6.13 — personal UI settings (theme, font, menu, notifications, composer). Loaded only by /me/profile/preferences. */
  @Column({ type: 'simple-json', nullable: true, select: false }) preferences: Record<string, any> | null;
  @CreateDateColumn() createdAt: Date;
}
