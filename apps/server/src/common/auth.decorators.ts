import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export type Role = 'ADMIN' | 'AGENT';
export interface AuthUser { id: string; role: Role; name: string; email: string }

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
