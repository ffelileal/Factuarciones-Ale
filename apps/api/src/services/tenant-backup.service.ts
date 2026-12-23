import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';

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
  { table: 'arca_contributor_concepts', sheetName: 'Conceptos ARCA contribuyente', scope: 'tenant' },
  { table: 'arca_concept_assignments', sheetName: 'Asignaciones ARCA', scope: 'tenant' },
  { table: 'arca_exports', sheetName: 'Exportaciones ARCA', scope: 'tenant' },
  { table: 'audit_logs', sheetName: 'Auditoria', scope: 'tenant' },
];

type GlobalUserBackupScope =
  | 'company_owner'
  | 'company'
  | 'company_or_uploader'
  | 'uploaded_by_user'
  | 'uploaded_batch'
  | 'payslip_company'
  | 'user_audit';

const GLOBAL_USER_BACKUP_SCOPES: Record<string, GlobalUserBackupScope> = {
  companies: 'company_owner',
  company_versions: 'company',
  company_branches: 'company',
  company_agreements: 'company',
  employees: 'company',
  employee_versions: 'company',
  employee_family_members: 'company',
  employee_employment_history: 'company',
  employee_leaves: 'company',
  employee_custom_parameters: 'company',
  documents: 'company_or_uploader',
  import_staging_batches: 'uploaded_by_user',
  import_staging_rows: 'uploaded_batch',
  payroll_periods: 'company',
  payroll_novelties: 'company',
  payrolls: 'company',
  payslips: 'company',
  payslip_versions: 'company',
  payroll_items: 'payslip_company',
  payroll_deductions: 'payslip_company',
  employer_contributions: 'payslip_company',
  arca_concept_mappings: 'company',
  arca_contributor_concepts: 'company',
  arca_concept_assignments: 'company',
  arca_exports: 'company',
  audit_logs: 'user_audit',
};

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

function toTypedCellValue(
  value: unknown,
  dataTypeId: number,
): ExcelJS.CellValue {
  if (typeof value === 'string' && dataTypeId === 1082 && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00.000Z`);
  }
  if (
    typeof value === 'string' &&
    [21, 23, 700, 701, 1700].includes(dataTypeId)
  ) {
    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) return numericValue;
  }
  return toCellValue(value);
}

function safeHeaders(columns: string[]): string[] {
  return columns.filter((column) => !SECRET_KEY_PATTERN.test(column));
}

export async function buildGlobalUserBackupWorkbook(
  client: PoolClient,
  userId: string,
  fullName: string,
): Promise<Buffer> {
  const generatedAt = new Date();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'AR-PAYROLL';
  workbook.created = generatedAt;
  workbook.subject = 'Respaldo de informacion de una cuenta';

  const userResult = await client.query(
    `SELECT id, username, email, full_name, status, created_at, last_login_at
       FROM public.users
      WHERE id = $1`,
    [userId],
  );
  const membershipsResult = await client.query(
    `SELECT tm.id, tm.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug,
            r.code AS role_code, tm.status, tm.is_default, tm.created_at
       FROM public.tenant_memberships tm
       JOIN public.tenants t ON t.id = tm.tenant_id
       JOIN public.roles r ON r.id = tm.role_id
      WHERE tm.user_id = $1
      ORDER BY tm.created_at, tm.id`,
    [userId],
  );
  const ownedCompanies = await client.query<{ id: string; tenant_id: string }>(
    `SELECT id, tenant_id
       FROM public.companies
      WHERE owner_user_id = $1`,
    [userId],
  );
  const tenantIds = [...new Set([
    ...membershipsResult.rows.map(
      (membership: { tenant_id: string }) => membership.tenant_id,
    ),
    ...ownedCompanies.rows.map((company) => company.tenant_id),
  ])];
  const exclusiveTenants = tenantIds.length > 0
    ? await client.query<{ tenant_id: string }>(
        `SELECT tenant.id AS tenant_id
           FROM public.tenants tenant
          WHERE tenant.id = ANY($1::UUID[])
            AND NOT EXISTS (
              SELECT 1
                FROM public.tenant_memberships other_membership
               WHERE other_membership.tenant_id = tenant.id
                 AND other_membership.user_id <> $2
            )`,
        [tenantIds, userId],
      )
    : { rows: [] as Array<{ tenant_id: string }> };
  const exclusiveTenantIds = exclusiveTenants.rows.map((tenant) => tenant.tenant_id);
  const companyIds = ownedCompanies.rows.map((company) => company.id);
  const sheets: Array<{
    sheetName: string;
    result: QueryResult<QueryResultRow>;
  }> = [
    { sheetName: 'Usuario', result: userResult },
    { sheetName: 'Membresias', result: membershipsResult },
  ];

  if (tenantIds.length > 0) {
    for (const spec of BACKUP_SHEETS.filter((sheet) => sheet.scope === 'tenant')) {
      const scope = GLOBAL_USER_BACKUP_SCOPES[spec.table];
      if (!scope) throw new Error(`No se definió el alcance individual para ${spec.table}.`);
      const whereClause = (() => {
        switch (scope) {
          case 'company_owner':
            return 'owner_user_id = $3';
          case 'company':
            return 'company_id = ANY($3::UUID[])';
          case 'company_or_uploader':
            return '(company_id = ANY($3::UUID[]) OR uploaded_by = $4)';
          case 'uploaded_by_user':
            return 'uploaded_by = $3';
          case 'uploaded_batch':
            return `batch_id IN (
                SELECT id FROM public.import_staging_batches
                 WHERE tenant_id = ANY($1::UUID[]) AND uploaded_by = $3
              )`;
          case 'payslip_company':
            return `payslip_version_id IN (
                SELECT id FROM public.payslip_versions
                 WHERE tenant_id = ANY($1::UUID[]) AND company_id = ANY($3::UUID[])
              )`;
          case 'user_audit':
            return 'user_id = $3';
        }
      })();
      const scopedValues = scope === 'company_owner' || scope === 'uploaded_by_user' ||
        scope === 'uploaded_batch' || scope === 'user_audit'
        ? [userId]
        : scope === 'company_or_uploader'
          ? [companyIds, userId]
          : [companyIds];
      const result = await client.query(
        `SELECT * FROM public.${spec.table}
          WHERE tenant_id = ANY($1::UUID[])
            AND (tenant_id = ANY($2::UUID[]) OR (${whereClause}))
          LIMIT ${MAX_EXCEL_ROWS + 1}`,
        [tenantIds, exclusiveTenantIds, ...scopedValues],
      );
      if (result.rows.length > MAX_EXCEL_ROWS) {
        throw new Error(`La hoja ${spec.sheetName} excede el máximo de filas permitido por Excel.`);
      }
      sheets.push({ sheetName: spec.sheetName, result });
    }
  }

  const metadataSheet = workbook.addWorksheet('LEEME');
  metadataSheet.addRows([
    ['Dato', 'Valor'],
    ['Usuario', fullName],
    ['Generado (UTC)', generatedAt.toISOString()],
    ['Tipo', 'Respaldo informativo Excel de las membresias y datos de la cuenta seleccionada.'],
    ['Archivos', 'Se incluyen metadatos de documentos; los binarios originales no se almacenan en la base de datos.'],
    ['Credenciales', 'Se excluyen contrasenas, tokens, secretos y credenciales.'],
  ]);
  metadataSheet.getRow(1).font = { bold: true };
  metadataSheet.getColumn(1).width = 28;
  metadataSheet.getColumn(2).width = 100;
  metadataSheet.getColumn(2).alignment = { wrapText: true, vertical: 'top' };

  const sheetCounts: Array<[string, number]> = [];
  for (const spec of sheets) {
    const columns = safeHeaders(spec.result.fields.map((field) => field.name));
    const worksheet = workbook.addWorksheet(spec.sheetName);
    worksheet.addRow(columns.map((column) => column.replace(/_/g, ' ')));
    worksheet.getRow(1).font = { bold: true };
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    worksheet.columns = columns.map((column) => ({
      width: Math.min(Math.max(column.length + 2, 14), 36),
    }));
    for (const row of spec.result.rows) {
      worksheet.addRow(
        columns.map((column) => {
          const field = spec.result.fields.find((item) => item.name === column);
          return toTypedCellValue(row[column], field?.dataTypeID ?? 0);
        }),
      );
    }
    sheetCounts.push([spec.sheetName, spec.result.rows.length]);
  }

  metadataSheet.addRow([]);
  metadataSheet.addRow(['Hoja', 'Registros']);
  metadataSheet.getRow(metadataSheet.rowCount).font = { bold: true };
  for (const count of sheetCounts) metadataSheet.addRow(count);
  return Buffer.from(await workbook.xlsx.writeBuffer());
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

export function createGlobalUserBackupFilename(username: string, generatedAt: Date): string {
  const safeUsername = username.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'usuario';
  const timestamp = generatedAt
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/:/g, '-');
  return `AR_PAYROLL_USUARIO_${safeUsername}_${timestamp}.xlsx`;
}

export function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export const tenantBackupMimeType = XLSX_MIME_TYPE;
