import type { PoolClient } from 'pg';
export declare function buildGlobalUserBackupWorkbook(client: PoolClient, userId: string, fullName: string): Promise<Buffer>;
export declare function buildTenantBackupWorkbook(client: PoolClient, tenantId: string, tenantName: string): Promise<Buffer>;
export declare function createBackupFilename(generatedAt: Date): string;
export declare function createGlobalUserBackupFilename(username: string, generatedAt: Date): string;
export declare function sha256(buffer: Buffer): string;
export declare const tenantBackupMimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
