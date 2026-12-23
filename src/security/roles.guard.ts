import { ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, CustomDecorator, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { rolesOfUser } from '../core/authorization.js';
import { isRecord } from '../core/values.js';

export const ROLES_KEY = 'rgc:roles';

/** Roles that may use a handler or a controller; any of them is enough. */
export const Roles = (...roles: string[]): CustomDecorator => SetMetadata(ROLES_KEY, roles);

/**
 * Checks `@Roles(...)` against `request.user`, which an authentication guard must have set. Role
 * names come from `roles` (names or `{ name }` objects) or `role`; `is_superuser` passes always.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length) return true;
    const { user } = context.switchToHttp().getRequest<{ user?: unknown }>();
    if (!isRecord(user)) throw new UnauthorizedException('Authentication required.');
    if (user['is_superuser'] === true) return true;
    const roles = rolesOfUser(user);
    if (required.some((role) => roles.includes(role))) return true;
    throw new ForbiddenException(`Insufficient role. Required one of: ${required.join(', ')}.`);
  }
}
