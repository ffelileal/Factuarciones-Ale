import type { CreateManagedUserRequestDto, UpdateManagedUserRequestDto } from '@ar-payroll/contracts';
import { type ActivatedSessionContext } from '../db/pool.js';
export interface GlobalUserRecord {
    id: string;
    username: string;
    full_name: string;
    email: string;
    status: string;
    created_at: string;
    last_login_at: string | null;
}
export interface TenantPurgeForeignKey {
    childTable: string;
    parentTable: string;
}
export declare function buildTenantPurgeOrder(tableNames: string[], foreignKeys: TenantPurgeForeignKey[]): string[];
export declare class GlobalAdminService {
    listUsers(actor: ActivatedSessionContext, search: string, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<GlobalUserRecord[]>;
    createUser(actor: ActivatedSessionContext, input: CreateManagedUserRequestDto, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        id: string;
        username: string;
        full_name: string;
        email: string;
    }>;
    updateUser(actor: ActivatedSessionContext, userId: string, input: UpdateManagedUserRequestDto, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        id: string;
        username: string;
        full_name: string;
        email: string;
    }>;
    deleteUser(actor: ActivatedSessionContext, userId: string, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        deleted: true;
        deletedTenantCount: number;
        deletedRowCount: number;
    }>;
    setUserStatus(actor: ActivatedSessionContext, userId: string, status: 'ACTIVE' | 'SUSPENDED', request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        id: string;
        status: string;
    }>;
    resetPassword(actor: ActivatedSessionContext, userId: string, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        temporaryPassword: string;
    }>;
    approvePendingUser(actor: ActivatedSessionContext, userId: string, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        approved_user_id: string;
        membership_status: string;
    }>;
    exportUser(actor: ActivatedSessionContext, userId: string, request: {
        ipAddress: string;
        userAgent: string | null;
    }): Promise<{
        content: Buffer;
        filename: string;
        mimeType: string;
    }>;
    private writeAudit;
}
export declare const globalAdminService: GlobalAdminService;
