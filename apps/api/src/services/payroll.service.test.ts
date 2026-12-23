import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { ActivatedSessionContext } from '../db/pool.js';
import { generateArcaLibroSueldosExport } from './payroll.service.js';

const context: ActivatedSessionContext = {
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
const conceptBasicoId = '40000000-0000-4000-8000-000000000100';
const contributorBasicoId = '90000000-0000-4000-8000-000000000101';

function createExportClient(cbu: string | null) {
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
        legajo: '0000000001',
        concept_id: conceptBasicoId,
        concept_code: '0100',
        concept_name: 'Sueldo / Jornal Básico',
        nature: 'REMUNERATIVE',
        quantity: '1',
        unit: 'PESOS',
        amount: '100000.00',
        debit_credit: 'C',
        print_order: 1,
        retroactive_period: null,
      }],
      rowCount: 1,
    })
    .mockResolvedValueOnce({
      rows: [{
        id: contributorBasicoId,
        contributor_cuit: '30698448411',
        employer_concept_code: '101',
        employer_description: 'SUELDO BASICO',
        arca_official_code: '110000',
        arca_description: 'Sueldo',
        is_repeatable: true,
        is_enabled: true,
        source_file_name: 'Conceptos_Contribuyente_30698448411_20261223003949.txt',
        imported_at: new Date(),
        updated_at: new Date(),
        disabled_at: null,
        aportes_sipa: true,
        contribuciones_sipa: true,
        aportes_inssjyp: true,
        contribuciones_inssjyp: true,
        aportes_obra_social: true,
        contribuciones_obra_social: true,
        aportes_fsr: true,
        contribuciones_fsr: true,
        aportes_renatea: true,
        contribuciones_renatea: true,
        contribuciones_aaff: true,
        contribuciones_fne: true,
        contribuciones_lrt: true,
        aportes_diferenciales: false,
        aportes_especiales: false,
      }],
      rowCount: 1,
    })
    .mockResolvedValueOnce({
      rows: [{ concept_id: conceptBasicoId, contributor_concept_id: contributorBasicoId }],
      rowCount: 1,
    })
    .mockResolvedValueOnce({ rows: [{ id: 'document-id' }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ id: 'export-id' }], rowCount: 1 });

  return { client: { query } as unknown as PoolClient, query };
}

describe('exportación ARCA LSD', () => {
  it('escribe el CBU almacenado en el registro 02 y el código del contribuyente en el 03', async () => {
    const { client } = createExportClient(employeeCbu);

    const result = await generateArcaLibroSueldosExport(
      client,
      context,
      'company-id',
      'payroll-id',
    );
    const lines = result.txtContent.split('\r\n');
    const employeeRecord = lines.find((line) => line.startsWith('02'));
    const conceptRecord = lines.find((line) => line.startsWith('03'));

    expect(employeeRecord?.slice(73, 95)).toBe(employeeCbu);
    expect(conceptRecord?.slice(13, 23)).toBe('101       ');
  });

  it('bloquea la exportación si el empleado no tiene un CBU válido', async () => {
    const { client, query } = createExportClient(null);

    await expect(
      generateArcaLibroSueldosExport(
        client,
        context,
        'company-id',
        'payroll-id',
      ),
    ).rejects.toThrow('debe tener un CBU válido de 22 dígitos');
    expect(query).toHaveBeenCalledTimes(5);
  });
});
