import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC, ROLES, Role } from '../../common/auth.decorators';
import { AuthService } from './auth.service';

/** Global guard: JWT from `Authorization: Bearer` or `?t=` (for <img>/<video> media URLs). spec: FR-3.1, NFR-4 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : (req.query?.t as string | undefined);
    if (!token) throw new UnauthorizedException();
    try {
      req.user = this.auth.verify(token); // also refuses locked accounts
    } catch {
      throw new UnauthorizedException();
    }
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    // FR-6.12 — SUPER_ADMIN passes every role check; ADMIN passes 'ADMIN' but not 'SUPER_ADMIN'.
    if (roles?.length && req.user.role !== 'SUPER_ADMIN' && !roles.includes(req.user.role)) throw new ForbiddenException();
    return true;
  }
}
