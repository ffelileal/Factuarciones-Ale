import type pg from 'pg';
import type { CreateManagedUserRequestDto } from '@ar-payroll/contracts';
import { type ActivatedSessionContext } from '../db/pool.js';
export declare class UserService {
    createManagedUser(client: pg.PoolClient, ctx: ActivatedSessionContext, input: CreateManagedUserRequestDto): Promise<{
        id: string;
        username: string;
        full_name: string;
        tenant_id: string;
    }>;
    listManagedUsers(client: pg.PoolClient, ctx: ActivatedSessionContext): Promise<{
        id: string;
        username: string;
        full_name: string;
        email: string;
        status: string;
        created_at: string;
    }[]>;
    approvePendingUser(client: pg.PoolClient, ctx: ActivatedSessionContext, userId: string): Promise<{
        approved_user_id: string;
        membership_status: string;
    }>;
    removeManagedUser(client: pg.PoolClient, ctx: ActivatedSessionContext, userId: string): Promise<{
        removed_user_id: string;
        user_status: string;
    }>;
    private assertOwner;
}
export declare const userService: UserService;
