import { type ActivatedSessionContext } from '../db/pool.js';
export declare function isGlobalAdminEmail(email: string | null | undefined): boolean;
export declare function assertGlobalAdmin(ctx: ActivatedSessionContext): void;
