import { AuthenticationError, type ActivatedSessionContext } from '../db/pool.js';

export function isGlobalAdminEmail(email: string | null | undefined): boolean {
  const configuredEmail = process.env.MASTER_EMAIL?.trim().toLowerCase();
  return Boolean(configuredEmail && email?.trim().toLowerCase() === configuredEmail);
}

export function assertGlobalAdmin(ctx: ActivatedSessionContext): void {
  if (!isGlobalAdminEmail(ctx.userEmail)) {
    throw new AuthenticationError('Acceso denegado. Se requiere la cuenta administradora global.', 403);
  }
}
