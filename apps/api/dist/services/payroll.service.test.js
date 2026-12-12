import { describe, expect, it, vi } from 'vitest';
import { generateArcaLibroSueldosExport } from './payroll.service.js';
const context = {
    sessionId: 'session',
    userId: 'user',
    userEmail: 'owner@example.test',
    userFullName: 'Owner',
    activeTenantId: 'tenant-id',
    tenantName: 'Tenant',
    tenantSlug: 'tenant',
    membershipId: 'membership',
    roleCode: 'OWNER',
};
const employeeCbu = '0012345678901234567890';
function createExportClient(cbu) {
    const query = vi
        .fn()
        .mockResolvedValueOnce({
        rows: [{
                id: 'payroll-id',
                liquidation_modality: 'MENSUAL',
                version: 1,
                employees_count: 1,
                period_code: '2026-01',
                arca_sequence_number: 1,
                cuit: '30698448411',
                legal_name: 'Empresa',
                payment_frequency: 'MENSUAL',
                payment_date: '20260131',
                accrual_start_date: '20260101',
            }],
        rowCount: 1,
    })
        .mockResolvedValueOnce({
        rows: [{
                cuil: '20123456789',
                legajo: '0000000001',
                cbu,
                worked_days: '30',
                worked_hours: '0',
                total_remunerative: '100000',
                total_non_remunerative: '0',
                payment_method_code: '3',
                arca_condition_code: '01',
                arca_situation_code: '01',
                arca_activity_code: '049',
                hiring_modality_code: '001',
                arca_siniestrado_code: '00',
                has_cct_insurance: true,
                has_scvo: true,
                obra_social_code: '123456',
                spouse_count: '0',
                child_count: '0',
                situation_start_day: '01',
            }],
        rowCount: 1,
    })
        .mockResolvedValueOnce({
        rows: [{
                cuil: '20123456789',
                concept_code: 'BASICO',
                quantity: '1',
                unit: 'PESOS',
                amount: '100000',
                debit_credit: 'C',
                print_order: 1,
            }],
        rowCount: 1,
    })
        .mockResolvedValueOnce({ rows: [{ id: 'document-id' }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 'export-id' }], rowCount: 1 });
    return { client: { query }, query };
}
describe('exportación ARCA LSD', () => {
    it('escribe el CBU almacenado del empleado en el registro 02', async () => {
        const { client } = createExportClient(employeeCbu);
        const result = await generateArcaLibroSueldosExport(client, context, 'company-id', 'payroll-id');
        const employeeRecord = result.txtContent
            .split('\r\n')
            .find((line) => line.startsWith('02'));
        expect(employeeRecord?.slice(73, 95)).toBe(employeeCbu);
    });
    it('bloquea la exportación si el empleado no tiene un CBU válido', async () => {
        const { client, query } = createExportClient(null);
        await expect(generateArcaLibroSueldosExport(client, context, 'company-id', 'payroll-id')).rejects.toThrow('debe tener un CBU válido de 22 dígitos');
        expect(query).toHaveBeenCalledTimes(3);
    });
});
