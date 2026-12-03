import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { PoolClient, QueryResultRow } from 'pg';

const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SECRET_KEY_PATTERN =
  /(password|token|secret|credential|private|api[_-]?key|session)/i;
const MAX_EXCEL_ROWS = 1_048_575;

interface BackupSheetSpec {
  table: string;
  sheetName: string;
  scope: 'tenant' | 'catalog';
}

const BACKUP_SHEETS: BackupSheetSpec[] = [
  { table: 'collective_agreements', sheetName: 'Convenios', scope: 'catalog' },
  { table: 'agreement_branches', sheetName: 'Ramas de convenio', scope: 'catalog' },
  { table: 'agreement_categories', sheetName: 'Categorias', scope: 'catalog' },
  { table: 'salary_scales', sheetName: 'Escalas salariales', scope: 'catalog' },
  { table: 'salary_scale_items', sheetName: 'Detalle de escalas', scope: 'catalog' },
  { table: 'payroll_concepts', sheetName: 'Conceptos', scope: 'catalog' },
  { table: 'payroll_rules', sheetName: 'Reglas de liquidacion', scope: 'catalog' },
  { table: 'system_parameters', sheetName: 'Parametros', scope: 'catalog' },
  { table: 'holiday_calendars', sheetName: 'Feriados', scope: 'catalog' },
  { table: 'payroll_novelty_types', sheetName: 'Tipos de novedades', scope: 'catalog' },
  { table: 'companies', sheetName: 'Empresas', scope: 'tenant' },
  { table: 'company_versions', sheetName: 'Versiones de empresas', scope: 'tenant' },
  { table: 'company_branches', sheetName: 'Sucursales', scope: 'tenant' },
  { table: 'company_agreements', sheetName: 'Convenios por empresa', scope: 'tenant' },
  { table: 'employees', sheetName: 'Empleados', scope: 'tenant' },
  { table: 'employee_versions', sheetName: 'Versiones de empleados', scope: 'tenant' },
  { table: 'employee_family_members', sheetName: 'Familiares', scope: 'tenant' },
  { table: 'employee_employment_history', sheetName: 'Historial laboral', scope: 'tenant' },
  { table: 'employee_leaves', sheetName: 'Licencias', scope: 'tenant' },
  { table: 'employee_custom_parameters', sheetName: 'Parametros de empleados', scope: 'tenant' },
  { table: 'documents', sheetName: 'Documentos (metadatos)', scope: 'tenant' },
  { table: 'import_staging_batches', sheetName: 'Lotes de importacion', scope: 'tenant' },
  { table: 'import_staging_rows', sheetName: 'Filas de importacion', scope: 'tenant' },
  { table: 'payroll_periods', sheetName: 'Periodos', scope: 'tenant' },
  { table: 'payroll_novelties', sheetName: 'Novedades', scope: 'tenant' },
  { table: 'payrolls', sheetName: 'Liquidaciones', scope: 'tenant' },
  { table: 'payslips', sheetName: 'Recibos', scope: 'tenant' },
  { table: 'payslip_versions', sheetName: 'Versiones de recibos', scope: 'tenant' },
  { table: 'payroll_items', sheetName: 'Detalles de liquidacion', scope: 'tenant' },
  { table: 'payroll_deductions', sheetName: 'Deducciones', scope: 'tenant' },
  { table: 'employer_contributions', sheetName: 'Contribuciones patronales', scope: 'tenant' },
  { table: 'arca_concept_mappings', sheetName: 'Equivalencias ARCA', scope: 'tenant' },
  { table: 'arca_exports', sheetName: 'Exportaciones ARCA', scope: 'tenant' },
  { table: 'audit_logs', sheetName: 'Auditoria', scope: 'tenant' },
];

function redactSensitiveProperties(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitiveProperties);
  }
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET_KEY_PATTERN.test(key) ? '[REDACTADO]' : redactSensitiveProperties(item),
      ]),
    );
  }
  return value;
}

function toCellValue(value: unknown): ExcelJS.CellValue {
  if (value === null || value === undefined) return '';
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value instanceof Date
  ) {
    if (typeof value === 'string' && value.length > 32_767) {
      throw new Error('Un campo supera el máximo de caracteres admitido por Excel.');
    }
    return value;
  }
  if (typeof value === 'bigint') return value.toString();
  if (Buffer.isBuffer(value)) return '[Contenido binario no incluido]';
  const json = JSON.stringify(redactSensitiveProperties(value));
  if (json.length > 32_767) {
    throw new Error('Un campo supera el máximo de caracteres admitido por Excel.');
  }
  return json;
}

function safeHeaders(columns: string[]): string[] {
  return columns.filter((column) => !SECRET_KEY_PATTERN.test(column));
}

export async function buildTenantBackupWorkbook(
  client: PoolClient,
  tenantId: string,
  tenantName: string,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'AR-PAYROLL';
  workbook.created = new Date();
  workbook.subject = 'Respaldo de informacion de la cuenta';

  const metadataSheet = workbook.addWorksheet('LEEME');
  metadataSheet.addRows([
    ['Dato', 'Valor'],
    ['Cuenta', tenantName],
    ['Generado (UTC)', new Date().toISOString()],
    ['Tipo', 'Respaldo informativo Excel; no es una copia completa de PostgreSQL.'],
    ['Archivos', 'Se incluyen metadatos de documentos. El sistema no conserva los binarios originales en la base de datos.'],
    ['Credenciales', 'Se excluyen contrasenas, tokens, secretos y credenciales.'],
  ]);
  metadataSheet.getRow(1).font = { bold: true };
  metadataSheet.getColumn(1).width = 28;
  metadataSheet.getColumn(2).width = 100;
  metadataSheet.getColumn(2).alignment = { wrapText: true, vertical: 'top' };

  const userRows = await client.query(
    `SELECT id, email, full_name, status, created_at, updated_at
     FROM public.users
     WHERE id IN (
       SELECT user_id FROM public.tenant_memberships WHERE tenant_id = $1
     )
     ORDER BY id`,
    [tenantId],
  );
  const memberships = await client.query(
    `SELECT id, tenant_id, user_id, role_id, invited_by, status, is_default, created_at, updated_at
     FROM public.tenant_memberships WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  );
  const roleRows = await client.query(
    `SELECT DISTINCT r.id, r.code, r.name, r.description, r.created_at
     FROM public.roles r
     JOIN public.tenant_memberships tm ON tm.role_id = r.id
     WHERE tm.tenant_id = $1 ORDER BY r.id`,
    [tenantId],
  );
  const permissionRows = await client.query(
    `SELECT DISTINCT p.id, p.code, p.module, p.description, p.created_at
     FROM public.permissions p
     JOIN public.role_permissions rp ON rp.permission_id = p.id
     JOIN public.tenant_memberships tm ON tm.role_id = rp.role_id
     WHERE tm.tenant_id = $1 ORDER BY p.id`,
    [tenantId],
  );
  const rolePermissionRows = await client.query(
    `SELECT rp.role_id, rp.permission_id, rp.granted_at
     FROM public.role_permissions rp
     WHERE rp.role_id IN (
       SELECT role_id FROM public.tenant_memberships WHERE tenant_id = $1
     )
     ORDER BY rp.role_id, rp.permission_id`,
    [tenantId],
  );

  const specialSheets: Array<{
    sheetName: string;
    columns: string[];
    rows: QueryResultRow[];
  }> = [
    { sheetName: 'Usuarios (sin credenciales)', columns: userRows.fields.map((field) => field.name), rows: userRows.rows },
    { sheetName: 'Membresias', columns: memberships.fields.map((field) => field.name), rows: memberships.rows },
    { sheetName: 'Roles', columns: roleRows.fields.map((field) => field.name), rows: roleRows.rows },
    { sheetName: 'Permisos', columns: permissionRows.fields.map((field) => field.name), rows: permissionRows.rows },
    { sheetName: 'Permisos por rol', columns: rolePermissionRows.fields.map((field) => field.name), rows: rolePermissionRows.rows },
  ];

  for (const spec of BACKUP_SHEETS) {
    const result = await client.query(
      `SELECT * FROM public.${spec.table}
       WHERE ${spec.scope === 'tenant' ? 'tenant_id = $1' : '(tenant_id IS NULL OR tenant_id = $1)'}
       LIMIT ${MAX_EXCEL_ROWS + 1}`,
      [tenantId],
    );
    if (result.rows.length > MAX_EXCEL_ROWS) {
      throw new Error(`La hoja ${spec.sheetName} excede el máximo de filas permitido por Excel.`);
    }
    specialSheets.push({
      sheetName: spec.sheetName,
      columns: result.fields.map((field) => field.name),
      rows: result.rows,
    });
  }

  const sheetCounts: Array<[string, number]> = [];
  for (const spec of specialSheets) {
    const columns = safeHeaders(spec.columns);
    const worksheet = workbook.addWorksheet(spec.sheetName);
    worksheet.addRow(columns.map((column) => column.replace(/_/g, ' ')));
    worksheet.getRow(1).font = { bold: true };
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    worksheet.columns = columns.map((column) => ({
      width: Math.min(Math.max(column.length + 2, 14), 36),
    }));
    for (const row of spec.rows) {
      worksheet.addRow(
        columns.map((column) => toCellValue(redactSensitiveProperties(row[column]))),
      );
    }
    sheetCounts.push([spec.sheetName, spec.rows.length]);
  }

  metadataSheet.addRow([]);
  metadataSheet.addRow(['Hoja', 'Registros']);
  metadataSheet.getRow(metadataSheet.rowCount).font = { bold: true };
  for (const count of sheetCounts) metadataSheet.addRow(count);

  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}

export function createBackupFilename(generatedAt: Date): string {
  const timestamp = generatedAt
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/:/g, '-');
  return `AR_PAYROLL_RESPALDO_${timestamp}.xlsx`;
}

export function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export const tenantBackupMimeType = XLSX_MIME_TYPE;
