import type { PoolClient } from 'pg';
import type { ActivatedSessionContext } from '../db/pool.js';
export interface ArcaExportablePayroll {
    id: string;
    company_id: string;
    company_name: string;
    company_cuit: string;
    period_code: string;
    liquidation_modality: string;
    status: string;
    version: number;
    employees_count: number;
    arca_sequence_number: number;
}
export declare function listArcaExportablePayrolls(client: PoolClient, tenantId: string): Promise<ArcaExportablePayroll[]>;
export declare function buildArcaBatchZip(client: PoolClient, ctx: ActivatedSessionContext, payrollIds: string[]): Promise<{
    buffer: Buffer;
    filename: string;
    payrolls: ArcaExportablePayroll[];
}>;
