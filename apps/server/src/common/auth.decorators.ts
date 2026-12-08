import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

/** FR-6.12 — SUPER_ADMIN: whole system (Fanpage, Meta app, CRM, Telegram, admin accounts); ADMIN: day-to-day running; AGENT: sale. */
export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'AGENT';
/** FR-6.12 — ADMIN and SUPER_ADMIN both pass every admin check; only @Roles('SUPER_ADMIN') is closed to ADMIN. */
export const isAdmin = (u?: { role?: string } | null) => u?.role === 'ADMIN' || u?.role === 'SUPER_ADMIN';
export const isSuper = (u?: { role?: string } | null) => u?.role === 'SUPER_ADMIN';
export interface AuthUser { id: string; role: Role; name: string; email: string }

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
