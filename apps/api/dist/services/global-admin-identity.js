import { AuthenticationError } from '../db/pool.js';
export function isGlobalAdminEmail(email) {
    const configuredEmail = process.env.MASTER_EMAIL?.trim().toLowerCase();
    return Boolean(configuredEmail && email?.trim().toLowerCase() === configuredEmail);
}
export function assertGlobalAdmin(ctx) {
    if (!isGlobalAdminEmail(ctx.userEmail)) {
        throw new AuthenticationError('Acceso denegado. Se requiere la cuenta administradora global.', 403);
    }
}
