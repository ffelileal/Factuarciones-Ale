import JSZip from 'jszip';
import type { PoolClient } from 'pg';
import type { ActivatedSessionContext } from '../db/pool.js';
import * as payrollService from './payroll.service.js';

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

export async function listArcaExportablePayrolls(
  client: PoolClient,
  tenantId: string,
): Promise<ArcaExportablePayroll[]> {
  const result = await client.query<ArcaExportablePayroll>(
    `SELECT p.id, p.company_id, cv.legal_name AS company_name, c.cuit AS company_cuit,
            pp.period_code, p.liquidation_modality, p.status, p.version, p.employees_count,
            pp.arca_sequence_number
     FROM public.payrolls p
     JOIN public.companies c
       ON c.tenant_id = p.tenant_id AND c.id = p.company_id
     JOIN public.company_versions cv
       ON cv.tenant_id = c.tenant_id AND cv.company_id = c.id
      AND cv.version = c.current_version
     JOIN public.payroll_periods pp
       ON pp.tenant_id = p.tenant_id AND pp.company_id = p.company_id AND pp.id = p.period_id
     WHERE p.tenant_id = $1
       AND p.status IN ('CALCULATED', 'APPROVED', 'RECTIFIED')
       AND p.employees_count > 0
     ORDER BY pp.year DESC, pp.month DESC, c.cuit, pp.arca_sequence_number, p.version DESC`,
    [tenantId],
  );
  return result.rows;
}

export async function buildArcaBatchZip(
  client: PoolClient,
  ctx: ActivatedSessionContext,
  payrollIds: string[],
): Promise<{ buffer: Buffer; filename: string; payrolls: ArcaExportablePayroll[] }> {
  const tenantId = ctx.activeTenantId;
  if (!tenantId) throw new Error('Se requiere una cuenta activa.');

  const selected = await client.query<ArcaExportablePayroll>(
    `SELECT p.id, p.company_id, cv.legal_name AS company_name, c.cuit AS company_cuit,
            pp.period_code, p.liquidation_modality, p.status, p.version, p.employees_count,
            pp.arca_sequence_number
     FROM public.payrolls p
     JOIN public.companies c
       ON c.tenant_id = p.tenant_id AND c.id = p.company_id
     JOIN public.company_versions cv
       ON cv.tenant_id = c.tenant_id AND cv.company_id = c.id
      AND cv.version = c.current_version
     JOIN public.payroll_periods pp
       ON pp.tenant_id = p.tenant_id AND pp.company_id = p.company_id AND pp.id = p.period_id
     WHERE p.tenant_id = $1
       AND p.id = ANY($2::uuid[])
       AND p.status IN ('CALCULATED', 'APPROVED', 'RECTIFIED')
       AND p.employees_count > 0`,
    [tenantId, payrollIds],
  );
  if (selected.rows.length !== payrollIds.length) {
    throw new Error('Una o más liquidaciones no están disponibles en tu cuenta.');
  }

  const selectedById = new Map(selected.rows.map((payroll) => [payroll.id, payroll]));
  const orderedPayrolls = payrollIds.map((id) => selectedById.get(id)!);
  const zip = new JSZip();
  const usedNames = new Set<string>();

  for (const payroll of orderedPayrolls) {
    const exportResult = await payrollService.generateArcaLibroSueldosExport(
      client,
      ctx,
      payroll.company_id,
      payroll.id,
    );
    let filename = exportResult.filename.replace(/[\\/:*?"<>|]/g, '_');
    if (usedNames.has(filename)) {
      filename = filename.replace(/\.txt$/i, `_${payroll.id.slice(0, 8)}.txt`);
    }
    if (usedNames.has(filename)) {
      throw new Error('No se pudieron generar nombres únicos para los TXT del archivo ZIP.');
    }
    usedNames.add(filename);
    zip.file(filename, exportResult.txtContent);
  }

  const date = new Date().toISOString().slice(0, 10);
  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return {
    buffer,
    filename: `ARCA_LSD_${date}.zip`,
    payrolls: orderedPayrolls,
  };
}
