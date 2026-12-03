import JSZip from 'jszip';
import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { ActivatedSessionContext } from '../db/pool.js';
import * as payrollService from './payroll.service.js';
import { buildArcaBatchZip } from './arca-bundle.service.js';

const tenantId = '00000000-0000-4000-8000-000000000001';
const payrollOne = '00000000-0000-4000-8000-000000000011';
const payrollTwo = '00000000-0000-4000-8000-000000000022';

const context: ActivatedSessionContext = {
  sessionId: 'session',
  userId: 'user',
  userEmail: 'counter@example.test',
  userFullName: 'Contador',
  activeTenantId: tenantId,
  tenantName: 'Tenant A',
  tenantSlug: 'tenant-a',
  membershipId: 'membership',
  roleCode: 'ADMIN',
};

function createClient(rows: Array<Record<string, unknown>>) {
  const query = vi.fn(async () => ({ rows, fields: [] }));
  return { client: { query } as unknown as PoolClient, query };
}

describe('paquete ZIP de exportaciones ARCA', () => {
  it('genera un TXT por liquidación y mantiene nombres sin colisiones', async () => {
    const { client } = createClient([
      { id: payrollOne, company_id: 'company-a', company_name: 'Empresa A' },
      { id: payrollTwo, company_id: 'company-b', company_name: 'Empresa B' },
    ]);
    const generator = vi
      .spyOn(payrollService, 'generateArcaLibroSueldosExport')
      .mockImplementation(async (_client, _ctx, _companyId, payrollId) => ({
        exportId: `export-${payrollId}`,
        filename: 'LSD_ARCA_30123456789_202612_L1.txt',
        sha256Hash: 'a'.repeat(64),
        txtContent: `TXT-${payrollId}`,
        employeesCount: 1,
      }));

    try {
      const result = await buildArcaBatchZip(client, context, [payrollOne, payrollTwo]);
      const archive = await JSZip.loadAsync(result.buffer);
      const files = Object.values(archive.files).filter((file) => !file.dir);
      const contents = await Promise.all(files.map((file) => file.async('string')));

      expect(files).toHaveLength(2);
      expect(files[0].name).not.toBe(files[1].name);
      expect(contents).toEqual([`TXT-${payrollOne}`, `TXT-${payrollTwo}`]);
      expect(generator).toHaveBeenCalledTimes(2);
    } finally {
      generator.mockRestore();
    }
  });

  it('rechaza liquidaciones que no pertenecen al tenant antes de generar archivos', async () => {
    const { client } = createClient([]);
    const generator = vi.spyOn(payrollService, 'generateArcaLibroSueldosExport');

    await expect(buildArcaBatchZip(client, context, [payrollOne])).rejects.toThrow(
      'no están disponibles',
    );
    expect(generator).not.toHaveBeenCalled();
    generator.mockRestore();
  });
});
