import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { User, UserRole } from '../../database/entities';
import { AuthUser } from '../../common/auth.decorators';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { PresenceService } from '../presence/presence.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Events } from '../../common/events';

export interface UpsertUserInput {
  name?: string; familyName?: string; givenName?: string; email?: string; password?: string; role?: UserRole; maxConcurrent?: number; isActive?: boolean; autoAssign?: boolean;
}

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly log = new Logger(UsersService.name);
  constructor(
    @InjectRepository(User) private readonly repo: Repository<User>,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly presence: PresenceService,
    private readonly events: EventEmitter2,
  ) {}

  /** spec: T0.4 — seed first admin */
  async onModuleInit() {
    if ((await this.repo.count()) > 0) return;
    const email = this.config.get<string>('admin.email');
    const password = this.config.get<string>('admin.password');
    if (!email || !password) return this.log.warn('No users and ADMIN_EMAIL/ADMIN_PASSWORD not set');
    await this.create({ name: 'Admin', email, password, role: 'SUPER_ADMIN' });
    this.log.log(`Seeded admin ${email}`);
  }

  list() {
    return this.repo.find({ order: { createdAt: 'ASC' } });
  }

  async get(id: string) {
    const u = await this.repo.findOneBy({ id });
    if (!u) throw new NotFoundException();
    return u;
  }

  async create(input: UpsertUserInput, actorId?: string, actor?: AuthUser) {
    if (actor) guardRole(actor, input.role ?? 'AGENT');
    const names = splitNames(input);
    if (!input.email || !input.password || !names.name) throw new BadRequestException('Thiếu tên/email/mật khẩu');
    if (await this.repo.findOneBy({ email: input.email.toLowerCase() })) throw new BadRequestException('Email đã tồn tại');
    const u = await this.repo.save(this.repo.create({
      ...names, email: input.email.toLowerCase(), role: input.role ?? 'AGENT',
      maxConcurrent: input.maxConcurrent ?? 5, isActive: input.isActive ?? true, autoAssign: input.autoAssign ?? null,
      passwordHash: await bcrypt.hash(input.password, 10),
    }));
    await this.audit.log(actorId ?? null, 'user.create', 'user', u.id, { email: u.email, role: u.role });
    const { passwordHash, ...safe } = u;
    return safe;
  }

  async update(id: string, input: UpsertUserInput, actorId: string, actor?: AuthUser) {
    const u = await this.get(id);
    if (actor) {
      guardRole(actor, u.role, 'Chỉ Super Admin được sửa tài khoản Admin / Super Admin');
      if (input.role !== undefined) guardRole(actor, input.role);
    }
    if (u.role === 'SUPER_ADMIN' && ((input.role !== undefined && input.role !== 'SUPER_ADMIN') || input.isActive === false)
      && (await this.repo.countBy({ role: 'SUPER_ADMIN', isActive: true })) <= 1)
      throw new BadRequestException('Phải còn ít nhất một Super Admin đang hoạt động');
    if (input.name !== undefined || input.givenName !== undefined || input.familyName !== undefined) {
      const names = splitNames(input);
      if (!names.name) throw new BadRequestException('Thiếu tên');
      Object.assign(u, names);
    }
    if (input.email !== undefined && input.email.toLowerCase() !== u.email) {
      const email = input.email.trim().toLowerCase();
      if (await this.repo.createQueryBuilder('x').where('LOWER(x.email) = :e', { e: email }).andWhere('x.id != :id', { id }).getExists())
        throw new BadRequestException('Email này đã được dùng cho tài khoản khác');
      u.email = email;
    }
    if (input.isActive === false && id === actorId) throw new BadRequestException('Không thể tự khoá tài khoản của mình');
    const roleChanged = input.role !== undefined && input.role !== u.role;
    if (input.role !== undefined) u.role = input.role;
    if (input.maxConcurrent !== undefined) u.maxConcurrent = input.maxConcurrent;
    if (input.isActive !== undefined) u.isActive = input.isActive;
    if (input.autoAssign !== undefined) u.autoAssign = input.autoAssign;
    if (input.password) (u as User).passwordHash = await bcrypt.hash(input.password, 10);
    await this.repo.save(u);
    if (roleChanged) { // FR-6.12 — takes effect on its open tokens now; sockets reconnect to join the right rooms
      this.auth.setRole(id, u.role);
      this.events.emit(Events.USER_LOCKED, { userId: id });
    }
    if (input.isActive !== undefined) {
      this.auth.setLocked(id, !input.isActive);
      if (!input.isActive) { // locked → offline now (its conversations go back to routing) and signed out
        await this.presence.setStatus(id, 'OFFLINE');
        this.events.emit(Events.USER_LOCKED, { userId: id });
      }
    }
    this.events.emit(Events.USER_UPDATED, { userId: id }); // FR-6.14 — staff lists / avatars refresh
    await this.audit.log(actorId, 'user.update', 'user', id, { ...input, password: input.password ? '***' : undefined });
    return this.get(id);
  }
}

/** FR-6.12 — an ADMIN manages AGENT accounts only; ADMIN / SUPER_ADMIN accounts belong to a SUPER_ADMIN. */
function guardRole(actor: AuthUser, role: UserRole, msg = 'Chỉ Super Admin được cấp quyền Admin / Super Admin') {
  if (actor.role !== 'SUPER_ADMIN' && role !== 'AGENT') throw new ForbiddenException(msg);
}

/** spec: FR-6.1 — Họ + Tên → full name. A bare `name` (older clients, seed) is split at its last word. */
function splitNames(i: { name?: string; familyName?: string; givenName?: string }) {
  if (i.givenName !== undefined || i.familyName !== undefined) {
    const familyName = i.familyName?.trim() || null;
    const givenName = i.givenName?.trim() || null;
    return { familyName, givenName, name: [familyName, givenName].filter(Boolean).join(' ') };
  }
  const name = (i.name ?? '').trim().replace(/\s+/g, ' ');
  const cut = name.lastIndexOf(' ');
  return { name, familyName: cut > 0 ? name.slice(0, cut) : null, givenName: name ? name.slice(cut + 1) : null };
}
