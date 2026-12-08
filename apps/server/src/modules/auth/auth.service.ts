import { Injectable, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { User } from '../../database/entities';
import { AuthUser } from '../../common/auth.decorators';

@Injectable()
export class AuthService implements OnModuleInit {
  /** Locked accounts: their still-valid JWTs are refused at once (HTTP + realtime). */
  private locked = new Set<string>();
  /** FR-6.12 — current role per user: a role change applies to tokens already issued. */
  private roles = new Map<string, AuthUser['role']>();

  constructor(@InjectRepository(User) private readonly users: Repository<User>, private readonly jwt: JwtService) {}

  async login(email: string, password: string) {
    const user = await this.users
      .createQueryBuilder('u').addSelect('u.passwordHash')
      .where('LOWER(u.email) = LOWER(:email)', { email }).getOne();
    if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException('Sai email hoặc mật khẩu');
    }
    const { passwordHash, ...safe } = user;
    return { token: this.issue(user), user: safe };
  }

  /** JWT for a user (login, Facebook login, after a profile change so the name/email in it stay current). */
  issue(user: Pick<User, 'id' | 'role' | 'name' | 'email'>) {
    const payload: AuthUser = { id: user.id, role: user.role, name: user.name, email: user.email };
    return this.jwt.sign(payload);
  }

  async onModuleInit() {
    for (const u of await this.users.find({ select: { id: true, isActive: true, role: true } })) {
      if (!u.isActive) this.locked.add(u.id);
      this.roles.set(u.id, u.role);
    }
  }

  setRole(userId: string, role: AuthUser['role']) { this.roles.set(userId, role); }

  setLocked(userId: string, locked: boolean) {
    if (locked) this.locked.add(userId); else this.locked.delete(userId);
  }

  verify(token: string): AuthUser {
    const user = this.jwt.verify<AuthUser>(token);
    if (this.locked.has(user.id)) throw new UnauthorizedException('Tài khoản đã bị khoá');
    const role = this.roles.get(user.id);
    return role && role !== user.role ? { ...user, role } : user;
  }
}
