import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tenantPool, adminPool } from '../../db/pool.js';
import { buildServer } from '../../server.js';
import { SEED_IDS } from '@ar-payroll/contracts';
import { globalAdminService } from '../../services/global-admin.service.js';
import {
  createEncryptedFullBackup,
  restoreAndVerifyBackup,
} from '../../services/backup.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('FASE 2 — Suite Integral de Verificación Arquitectónica (Subfases 2A, 2B, 2C y 2D)', () => {
  const app = buildServer();

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Baja lógica de cuentas con historial protegido', () => {
    it('oculta y suspende la cuenta sin alterar la auditoría ni los tenants protegidos', async () => {
      const userId = 'fa000000-0000-4000-8000-000000000022';
      const tenantId = 'fa000000-0000-4000-8000-000000000023';
      const username = 'archive_test_user';
      const email = `${username}@local.ar`;
      const previousMasterEmail = process.env.MASTER_EMAIL;
      const adminEmail = 'global-admin-test@local.test';
      const actor = {
        sessionId: 'global-admin-test-session',
        userId: SEED_IDS.USER_A,
        userEmail: adminEmail,
        userFullName: 'Administrador de prueba',
        activeTenantId: null,
        tenantName: null,
        tenantSlug: null,
        membershipId: null,
        roleCode: null,
      };
      const request = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
      process.env.MASTER_EMAIL = adminEmail;

      try {
        await adminPool.query(
          `INSERT INTO public.users (id, email, username, full_name, password_hash, status)
           VALUES ($1, $2, $3, 'Usuario de prueba', 'test-hash', 'ACTIVE')
           ON CONFLICT (id) DO UPDATE
             SET email = EXCLUDED.email, username = EXCLUDED.username,
                 full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash,
                 status = 'ACTIVE', deleted_at = NULL`,
          [userId, email, username],
        );
        await adminPool.query(
          `INSERT INTO public.tenants (id, name, slug)
           VALUES ($1, 'Tenant de prueba archivado', 'archive-test-user')
           ON CONFLICT (id) DO UPDATE SET status = 'ACTIVE'`,
          [tenantId],
        );
        const ownerRole = await adminPool.query<{ id: string }>(
          `SELECT id FROM public.roles WHERE code = 'OWNER'`,
        );
        const ownerRoleId = ownerRole.rows[0]?.id;
        if (!ownerRoleId) throw new Error('No se encontró el rol OWNER para la prueba.');
        await adminPool.query(
          `INSERT INTO public.tenant_memberships (tenant_id, user_id, role_id, status, is_default)
           VALUES ($1, $2, $3, 'ACTIVE', true)
           ON CONFLICT (tenant_id, user_id) DO UPDATE
             SET role_id = EXCLUDED.role_id, status = 'ACTIVE', is_default = true`,
          [tenantId, userId, ownerRoleId],
        );
        await adminPool.query(
          `INSERT INTO public.audit_logs (tenant_id, user_id, action, module, target_table, outcome)
           SELECT $1, $2, 'TEST_ARCHIVE_PROTECTED', 'SECURITY', 'users', 'SUCCESS'
            WHERE NOT EXISTS (
              SELECT 1 FROM public.audit_logs
               WHERE tenant_id = $1 AND action = 'TEST_ARCHIVE_PROTECTED'
            )`,
          [tenantId, userId],
        );
        const tokenHash = crypto.randomBytes(32).toString('hex');
        await adminPool.query(
          `INSERT INTO public.sessions (user_id, token_hash, expires_at)
           VALUES ($1, $2, now() + interval '1 day')`,
          [userId, tokenHash],
        );

        const deletion = await globalAdminService.deleteUser(actor, userId, request);
        expect(deletion).toEqual({
          deleted: true,
          archived: true,
          deletedTenantCount: 0,
          deletedRowCount: 0,
        });

        const account = await adminPool.query<{
          username: string;
          email: string;
          full_name: string;
          status: string;
          deleted_at: Date | null;
        }>(
          `SELECT username, email, full_name, status, deleted_at
             FROM public.users WHERE id = $1`,
          [userId],
        );
        expect(account.rows[0]).toMatchObject({
          username: `deleted_${userId.replace(/-/g, '')}`,
          email: `deleted+${userId}@deleted.invalid`,
          full_name: 'Cuenta eliminada',
          status: 'SUSPENDED',
        });
        expect(account.rows[0].deleted_at).not.toBeNull();

        const retained = await adminPool.query<{
          audit_count: string;
          tenant_exists: boolean;
          membership_status: string;
          session_revoked: boolean;
        }>(
          `SELECT
             (SELECT count(*)::text FROM public.audit_logs WHERE tenant_id = $1) AS audit_count,
             EXISTS (SELECT 1 FROM public.tenants WHERE id = $1) AS tenant_exists,
             (SELECT status FROM public.tenant_memberships
               WHERE tenant_id = $1 AND user_id = $2) AS membership_status,
             EXISTS (SELECT 1 FROM public.sessions
               WHERE user_id = $2 AND token_hash = $3 AND revoked_at IS NOT NULL) AS session_revoked`,
          [tenantId, userId, tokenHash],
        );
        expect(Number(retained.rows[0].audit_count)).toBeGreaterThan(0);
        expect(retained.rows[0]).toMatchObject({
          tenant_exists: true,
          membership_status: 'REVOKED',
          session_revoked: true,
        });

        const visibleUsers = await globalAdminService.listUsers(actor, '', request);
        expect(visibleUsers.some((user) => user.id === userId)).toBe(false);
      } finally {
        if (previousMasterEmail === undefined) delete process.env.MASTER_EMAIL;
        else process.env.MASTER_EMAIL = previousMasterEmail;
      }
    });
  });

  // =========================================================================
  // SUBFASE 2A: CONCILIACIÓN DEL MODELO (INVENTARIO ACTUAL), FK COMPUESTAS E INMUTABILIDAD
  // =========================================================================
  describe('Subfase 2A: Modelo de Datos (Inventario Actual), FK Compuestas Intra-Tenant e Inmutabilidad', () => {
    it('Verifica el inventario físico actual y las tablas privadas obligatorias', async () => {
      const res = await adminPool.query<{ table_name: string }>(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
          AND table_name <> '_schema_migrations'
        ORDER BY table_name ASC
      `);

      expect(res.rowCount).toBe(45);
      const tableNames = res.rows.map((r) => r.table_name);
      expect(tableNames).toContain('role_permissions');
      expect(tableNames).toContain('tenants');
      expect(tableNames).toContain('users');
      expect(tableNames).toContain('tenant_memberships');
      expect(tableNames).toContain('sessions');
      expect(tableNames).toContain('companies');
      expect(tableNames).toContain('company_versions');
      expect(tableNames).toContain('employees');
      expect(tableNames).toContain('employee_versions');
      expect(tableNames).toContain('payroll_periods');
      expect(tableNames).toContain('payroll_novelties');
      expect(tableNames).toContain('payrolls');
      expect(tableNames).toContain('payslips');
      expect(tableNames).toContain('payslip_versions');
      expect(tableNames).toContain('payroll_items');
      expect(tableNames).toContain('payroll_deductions');
      expect(tableNames).toContain('employer_contributions');
      expect(tableNames).toContain('documents');
      expect(tableNames).toContain('audit_logs');
      expect(tableNames).toContain('arca_exports');
      expect(tableNames).toContain('tenant_backup_artifacts');
      expect(tableNames).toContain('global_admin_audit_logs');
      expect(tableNames).toContain('arca_contributor_concepts');
      expect(tableNames).toContain('arca_concept_assignments');
    });

    it('Rechaza mediante FK compuestas intra-tenant vincular un empleado de la Empresa A1 en una novedad de la Empresa A2 dentro del mismo tenant', async () => {
      const client = await adminPool.connect();
      try {
        await client.query('BEGIN');

        // Crear una segunda empresa dentro del MISMO Tenant A
        const compA2Id = 'a2000000-0000-4000-8000-000000000002';
        await client.query(
          `INSERT INTO public.companies
             (id, tenant_id, cuit, current_version, is_active, created_by, owner_user_id)
           VALUES ($1, $2, '30998877665', 1, true, $3, $3)`,
          [compA2Id, SEED_IDS.TENANT_A, SEED_IDS.USER_A],
        );

        // Crear un empleado perteneciente a la Empresa A1 (Combina SH)
        const empA1Id = 'e1000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.employees (id, tenant_id, company_id, cuil, dni, legajo, hire_date, created_by)
           VALUES ($1, $2, $3, '20991112223', '99111222', '901', '1999-05-01', $4)`,
          [empA1Id, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, SEED_IDS.USER_A],
        );

        // Crear un período en la Empresa A2
        const periodA2Id = 'f2000000-0000-4000-8000-000000000002';
        await client.query(
          `INSERT INTO public.payroll_periods (
             id, tenant_id, company_id, year, month, period_code, liquidation_modality,
             payment_frequency, arca_sequence_number, accrual_start_date, accrual_end_date,
             closing_date, legal_due_date, scheduled_payment_date, created_by
           ) VALUES (
             $1, $2, $3, 2026, 10, '2026-10', 'MENSUAL',
             'MENSUAL', 1, '2026-10-01', '2026-10-31',
             '2026-10-31', '2026-11-05', '2026-11-04', $4
           )`,
          [periodA2Id, SEED_IDS.TENANT_A, compA2Id, SEED_IDS.USER_A],
        );

        // Crear un tipo de novedad en el Tenant A
        const novTypeId = 'd1000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payroll_novelty_types (id, tenant_id, code, name, group_category, default_unit)
           VALUES ($1, $2, 'HORAS_NORMALES', 'Horas Normales Quincena', 'ASISTENCIA', 'HORA')`,
          [novTypeId, SEED_IDS.TENANT_A],
        );

        // Intentar insertar una novedad asociando el período de Empresa A2 con el empleado de Empresa A1:
        // Debe fallar por la FK compuesta fk_pn_employee_same_company(tenant_id, company_id, employee_id)
        await expect(
          client.query(
            `INSERT INTO public.payroll_novelties (
               tenant_id, company_id, period_id, employee_id, novelty_type_id,
               quantity, unit, unit_or_fixed_amount, created_by, updated_by
             ) VALUES ($1, $2, $3, $4, $5, 96, 'HORA', 0, $6, $6)`,
            [SEED_IDS.TENANT_A, compA2Id, periodA2Id, empA1Id, novTypeId, SEED_IDS.USER_A],
          ),
        ).rejects.toThrow(/fk_pn_employee_same_company/);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('Impide mediante triggers de catálogo híbrido vincular una empresa del Tenant A a un convenio privado del Tenant B', async () => {
      const client = await adminPool.connect();
      try {
        await client.query('BEGIN');
        const privateCbaB = '3b000000-0000-4000-8000-000000000099';
        await client.query(
          `INSERT INTO public.collective_agreements (
             id, tenant_id, cct_number, name, union_name, activity, territorial_scope,
             default_remuneration_modality, default_payment_frequency
           ) VALUES (
             $1, $2, '999/26', 'Convenio Privado del Socio B', 'Sindicato B', 'Actividad B', 'Santa Fe',
             'MENSUALIZADO', 'MENSUAL'
           )`,
          [privateCbaB, SEED_IDS.TENANT_B],
        );

        await expect(
          client.query(
            `INSERT INTO public.company_agreements (tenant_id, company_id, agreement_id, confirmed_by)
             VALUES ($1, $2, $3, $4)`,
            [SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, privateCbaB, SEED_IDS.USER_A],
          ),
        ).rejects.toThrow(/HYBRID_CATALOG_TENANT_MISMATCH/);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('Bloquea mediante los 4 triggers de inmutabilidad cualquier UPDATE o DELETE sobre liquidaciones/recibos aprobados, sus renglones, documentos inmutables y audit_logs', async () => {
      const client = await adminPool.connect();
      const expectImmutableError = async (sql: string, params: unknown[]) => {
        await client.query('SAVEPOINT sp_imm');
        try {
          await expect(client.query(sql, params)).rejects.toThrow(/IMMUTABILITY_VIOLATION/);
        } finally {
          await client.query('ROLLBACK TO SAVEPOINT sp_imm');
        }
      };

      try {
        await client.query('BEGIN');

        // 1. Trigger 4: Insertar registro de auditoría y verificar que no se puede modificar ni borrar
        const auditRes = await client.query<{ id: string }>(
          `INSERT INTO public.audit_logs (tenant_id, user_id, action, module, target_table, outcome)
           VALUES ($1, $2, 'TEST_IMMUTABLE', 'SECURITY', 'companies', 'SUCCESS') RETURNING id`,
          [SEED_IDS.TENANT_A, SEED_IDS.USER_A],
        );
        const auditId = auditRes.rows[0].id;

        await expectImmutableError(
          `UPDATE public.audit_logs SET action = 'TAMPERED' WHERE id = $1`,
          [auditId],
        );
        await expectImmutableError(`DELETE FROM public.audit_logs WHERE id = $1`, [auditId]);

        // 2. Trigger 3: Insertar documento marcado como inmutable y verificar que no se puede modificar ni borrar
        const docRes = await client.query<{ id: string }>(
          `INSERT INTO public.documents (
             tenant_id, company_id, document_type, title, original_filename,
             storage_key, mime_type, size_bytes, sha256_hash, is_immutable, uploaded_by
           ) VALUES (
             $1, $2, 'RECIBO_SUELDO_PDF', 'Recibo Octubre 2026', 'recibo.pdf',
             'tenants/a/recibo.pdf', 'application/pdf', 4096,
             'a3f5c8e90123456789abcdef0123456789abcdef0123456789abcdef01234567', true, $3
           ) RETURNING id`,
          [SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, SEED_IDS.USER_A],
        );
        const docId = docRes.rows[0].id;

        await expectImmutableError(`UPDATE public.documents SET title = 'Alterado' WHERE id = $1`, [
          docId,
        ]);
        await expectImmutableError(`DELETE FROM public.documents WHERE id = $1`, [docId]);

        // 3. Triggers 1 y 2: Crear período, liquidación, recibo, versión de recibo y renglón de liquidación,
        // marcar como aprobado/inmutable y verificar bloqueo de mutación
        const branchId = 'c1000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.company_branches (id, tenant_id, company_id, code, name, address, locality, province, postal_code)
           VALUES ($1, $2, $3, 'PLANTA_SUR', 'Planta Córdoba', 'Av. Sabattini 3200', 'Córdoba', 'Córdoba', '5000')`,
          [branchId, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA],
        );

        const empId = 'e9000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.employees (id, tenant_id, company_id, cuil, dni, legajo, hire_date, created_by)
           VALUES ($1, $2, $3, '20993334445', '99333444', '902', '2019-09-02', $4)`,
          [empId, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, SEED_IDS.USER_A],
        );

        const empVerId = 'e9100000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.employee_versions (
             id, tenant_id, company_id, employee_id, branch_id, agreement_id, agreement_branch_id, category_id,
             version, valid_from, last_name, first_name, birth_date, registered_sex, marital_status,
             address, locality, province, postal_code, contract_type, job_position, schedule_type,
             habitual_schedule, remuneration_modality, remuneration_unit, payment_frequency,
             workplace_location, obra_social_code, obra_social_name, change_reason, updated_by
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8,
             1, '2019-09-02', 'TEJEDOR', 'GONZALO MATIAS', '1999-04-10', 'M', 'SOLTERO',
             'Av. Colón 1500', 'Córdoba', 'Córdoba', '5000', 'TIEMPO_INDETERMINADO', 'Operario', 'COMPLETA',
             'Lunes a Viernes 08 a 17', 'JORNALIZADO', 'HORA', 'QUINCENAL',
             'Planta Córdoba', '112103', 'OSUOMRA', 'Alta inicial', $9
           )`,
          [
            empVerId,
            SEED_IDS.TENANT_A,
            SEED_IDS.COMPANY_A_COMBINA,
            empId,
            branchId,
            SEED_IDS.CBA_UOM,
            SEED_IDS.CBA_UOM_BRANCH_R4,
            SEED_IDS.CBA_UOM_CAT_OFICIAL_MULTIPLE,
            SEED_IDS.USER_A,
          ],
        );

        const scaleId = '33000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.salary_scales (
             id, tenant_id, agreement_id, branch_id, version, agreement_number, period_code,
             valid_from, valid_to, status
           ) VALUES (
             $1, NULL, $2, $3, 99, 'Acuerdo UOM Octubre 2026 Test', '2026-10',
             '2026-10-01', '2026-10-31', 'VALIDATED'
           ) ON CONFLICT (id) DO NOTHING`,
          [scaleId, SEED_IDS.CBA_UOM, SEED_IDS.CBA_UOM_BRANCH_R4],
        );

        const periodId = 'f9000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payroll_periods (
             id, tenant_id, company_id, year, month, period_code, liquidation_modality,
             payment_frequency, arca_sequence_number, accrual_start_date, accrual_end_date,
             closing_date, legal_due_date, scheduled_payment_date, created_by
           ) VALUES (
             $1, $2, $3, 2025, 9, '2025-09', 'MENSUAL',
             'MENSUAL', 3, '2025-09-01', '2025-09-30',
             '2025-09-30', '2025-10-05', '2025-10-04', $4
           )`,
          [periodId, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, SEED_IDS.USER_A],
        );

        const payrollId = 'c9000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payrolls (
             id, tenant_id, company_id, period_id, version, liquidation_modality, status,
             total_remunerative, total_deductions, total_net_pay, engine_version, is_immutable, calculated_by
           ) VALUES (
             $1, $2, $3, $4, 1, 'SEGUNDA_QUINCENA', 'DRAFT',
             886821.12, 189872.02, 696949.10, '1.0.0', false, $5
           )`,
          [payrollId, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, periodId, SEED_IDS.USER_A],
        );

        const payslipId = 'd9000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payslips (id, tenant_id, company_id, payroll_id, employee_id, receipt_code, status)
           VALUES ($1, $2, $3, $4, $5, 'REC-2026-10-2Q-0002', 'DRAFT')`,
          [payslipId, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA, payrollId, empId],
        );

        const pvId = 'd9100000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payslip_versions (
             id, tenant_id, company_id, employee_id, payslip_id, company_version_id, employee_version_id,
             salary_scale_id, category_id, version_number, remuneration_modality, remuneration_unit,
             payment_frequency, total_remunerative, total_non_remunerative, total_deductions, net_pay,
             net_pay_in_words, total_employer_contributions, total_employer_cost, calculation_snapshot,
             sha256_hash, is_immutable
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             $8, $9, 1, 'JORNALIZADO', 'HORA',
             'QUINCENAL', 886821.12, 0, 189872.02, 696949.10,
             'PESOS SEISCIENTOS NOVENTA Y SEIS MIL NOVECIENTOS CUARENTA Y NUEVE CON 10/100',
             0, 886821.12, '{"scaleVersion": 1}'::jsonb,
             'b3f5c8e90123456789abcdef0123456789abcdef0123456789abcdef01234567', false
           )`,
          [
            pvId,
            SEED_IDS.TENANT_A,
            SEED_IDS.COMPANY_A_COMBINA,
            empId,
            payslipId,
            SEED_IDS.COMPANY_A_VERSION_1,
            empVerId,
            scaleId,
            SEED_IDS.CBA_UOM_CAT_OFICIAL_MULTIPLE,
          ],
        );

        const conceptId = '34000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payroll_concepts (id, tenant_id, agreement_id, code, name, nature, default_unit, accrual_scope)
           VALUES ($1, NULL, $2, 'BASICO_HORAS', 'Horas Normales Quincena', 'REMUNERATIVE', 'HORA', 'PER_PAY_PERIOD')`,
          [conceptId, SEED_IDS.CBA_UOM],
        );

        const itemId = 'b9000000-0000-4000-8000-000000000001';
        await client.query(
          `INSERT INTO public.payroll_items (
             id, tenant_id, payslip_version_id, concept_id, concept_code, concept_name,
             item_nature, unit, quantity, calculation_base, exact_amount, rounded_amount, formula_applied
           ) VALUES (
             $1, $2, $3, $4, 'BASICO_HORAS', 'Horas Normales Quincena',
             'REMUNERATIVE', 'HORA', 96, 7684.00, 737664.00, 737664.00, 'quantity * hourly_rate'
           )`,
          [itemId, SEED_IDS.TENANT_A, pvId, conceptId],
        );

        // Aprobar liquidación y sellar versión de recibo como inmutable
        await client.query(
          `UPDATE public.payrolls SET status = 'APPROVED', is_immutable = true WHERE id = $1`,
          [payrollId],
        );
        await client.query(
          `UPDATE public.payslip_versions SET is_immutable = true WHERE id = $1`,
          [pvId],
        );

        // Intentar alterar la liquidación aprobada, la versión del recibo o sus renglones debe fallar
        await expectImmutableError(
          `UPDATE public.payrolls SET total_net_pay = 100.00 WHERE id = $1`,
          [payrollId],
        );
        await expectImmutableError(
          `UPDATE public.payslip_versions SET net_pay = 100.00 WHERE id = $1`,
          [pvId],
        );
        await expectImmutableError(
          `UPDATE public.payroll_items SET rounded_amount = 100.00 WHERE id = $1`,
          [itemId],
        );
        await expectImmutableError(`DELETE FROM public.payroll_items WHERE id = $1`, [itemId]);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });
  });

  // =========================================================================
  // SUBFASE 2B: AISLAMIENTO MULTI-TENANT, FORCE RLS Y FIRMA HMAC TRANSACCIONAL
  // =========================================================================
  describe('Subfase 2B: Seguridad PostgreSQL FORCE RLS, Protección Anti-Spoofing HMAC y Aislamiento Usuario A vs. Usuario B', () => {
    it('Permite el autorregistro sin otorgar privilegios de administración de usuarios', async () => {
      const username = `private_${Date.now()}`;
      const registerRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          firstName: 'Cuenta',
          lastName: 'Privada',
          username,
          password: 'Private_Sueldos_2026!',
          confirmPassword: 'Private_Sueldos_2026!',
        },
      });

      expect(registerRes.statusCode).toBe(201);

      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: username,
          password: 'Private_Sueldos_2026!',
          deviceName: 'Self registration test',
        },
      });
      expect(loginRes.statusCode).toBe(200);
      const token = loginRes.json().sessionToken;

      const profile = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(profile.statusCode).toBe(200);
      expect(profile.json().roleCode).toBe('ADMIN');

      const listUsers = await app.inject({
        method: 'GET',
        url: '/api/v1/users',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(listUsers.statusCode).toBe(403);

      const createUser = await app.inject({
        method: 'POST',
        url: '/api/v1/users',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          firstName: 'No',
          lastName: 'Autorizado',
          username: `managed_${Date.now()}`,
          password: 'ManagedUser2026!',
        },
      });
      expect(createUser.statusCode).toBe(403);
    }, 15000);

    it('Verifica que app_tenant_user tiene rolbypassrls = false y las tablas privadas tienen FORCE ROW LEVEL SECURITY activo', async () => {
      const res = await tenantPool.query<{
        current_user: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
        forced_tables: string;
      }>(`
        SELECT
          current_user,
          (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS rolsuper,
          (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS rolbypassrls,
          (SELECT count(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_schema_migrations' AND c.relforcerowsecurity = true) AS forced_tables
      `);

      expect(res.rows[0].current_user).toBe('app_tenant_user');
      expect(res.rows[0].rolsuper).toBe(false);
      expect(res.rows[0].rolbypassrls).toBe(false);
      expect(Number(res.rows[0].forced_tables)).toBe(44);
    });

    it('Impide la suplantación manual de variables de sesión (SET LOCAL app.ctx_tenant_id) sin firma HMAC válida', async () => {
      const client = await tenantPool.connect();
      try {
        await client.query('BEGIN');

        // Intento malicioso de fijar manualmente las variables de sesión sin pasar por activate_session_context
        await client.query(`SET LOCAL app.ctx_user_id = '${SEED_IDS.USER_A}'`);
        await client.query(`SET LOCAL app.ctx_tenant_id = '${SEED_IDS.TENANT_A}'`);
        await client.query(`SET LOCAL app.ctx_role = 'OWNER'`);
        await client.query(`SET LOCAL app.ctx_sig = 'firma_falsa_inventada'`);

        const check = await client.query<{ verified_tenant: string | null }>(
          `SELECT auth_internal.verified_tenant_id()::text AS verified_tenant`,
        );
        expect(check.rows[0].verified_tenant).toBeNull();

        // La consulta a companies debe devolver exactamente 0 filas
        const companiesRes = await client.query(`SELECT * FROM public.companies`);
        expect(companiesRes.rowCount).toBe(0);

        // El rol app_tenant_user no puede leer la tabla privada de secretos HMAC
        await expect(
          client.query(`SELECT * FROM auth_internal.instance_secrets`),
        ).rejects.toThrow(/permiso denegado|permission denied/i);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('Garantiza aislamiento total entre Usuario A (Papá) y Usuario B (Socio) en API y Base de Datos', async () => {
      // 1. Login Usuario A (Papá)
      const loginARes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'papa@estudiocontable.ar',
          password: 'Papa_Sueldos_2026!',
        },
      });
      expect(loginARes.statusCode).toBe(200);
      const authA = loginARes.json();
      expect(authA.hasActiveAccount).toBe(true);

      // 2. Login Usuario B (Socio)
      const loginBRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'socio@estudiocontable.ar',
          password: 'Socio_Sueldos_2026!',
        },
      });
      expect(loginBRes.statusCode).toBe(200);
      const authB = loginBRes.json();
      expect(authB.hasActiveAccount).toBe(true);

      // 3. Usuario A lista sus empresas -> solo ve ARRIETA JORGE Y COMBINA ALDO JAVIER S.H.
      const compARes = await app.inject({
        method: 'GET',
        url: '/api/v1/companies',
        headers: { Authorization: `Bearer ${authA.sessionToken}` },
      });
      expect(compARes.statusCode).toBe(200);
      const companiesA = compARes.json().companies;
      expect(companiesA).toHaveLength(1);
      expect(companiesA[0].id).toBe(SEED_IDS.COMPANY_A_COMBINA);
      expect(companiesA[0].cuit).toBe('30698448411');

      await adminPool.query(
        `UPDATE public.companies
         SET owner_user_id = $1
         WHERE tenant_id = $2 AND id = $3`,
        [SEED_IDS.USER_MULTI, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA],
      );
      try {
        const ownerIsolationRes = await app.inject({
          method: 'GET',
          url: '/api/v1/companies',
          headers: { Authorization: `Bearer ${authA.sessionToken}` },
        });
        expect(ownerIsolationRes.statusCode).toBe(200);
        expect(ownerIsolationRes.json().companies).toHaveLength(0);
      } finally {
        await adminPool.query(
          `UPDATE public.companies
           SET owner_user_id = $1
           WHERE tenant_id = $2 AND id = $3`,
          [SEED_IDS.USER_A, SEED_IDS.TENANT_A, SEED_IDS.COMPANY_A_COMBINA],
        );
      }

      // 4. Usuario B lista sus empresas -> solo ve METALÚRGICA DEL SUR S.R.L.
      const compBRes = await app.inject({
        method: 'GET',
        url: '/api/v1/companies',
        headers: { Authorization: `Bearer ${authB.sessionToken}` },
      });
      expect(compBRes.statusCode).toBe(200);
      const companiesB = compBRes.json().companies;
      expect(companiesB).toHaveLength(1);
      expect(companiesB[0].id).toBe(SEED_IDS.COMPANY_B_SOCIO);

      // 5. Intento de lectura cruzada por UUID: Usuario A intenta leer la empresa de Usuario B
      const crossReadRes = await app.inject({
        method: 'GET',
        url: `/api/v1/companies/${SEED_IDS.COMPANY_B_SOCIO}`,
        headers: { Authorization: `Bearer ${authA.sessionToken}` },
      });
      expect(crossReadRes.statusCode).toBe(404);

      // 6. La API ya no permite cambiar el contexto interno de la cuenta
      const workspaceSwitchRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/select-workspace',
        headers: { Authorization: `Bearer ${authA.sessionToken}` },
        payload: { tenantId: SEED_IDS.TENANT_B },
      });
      expect(workspaceSwitchRes.statusCode).toBe(404);
    });

    it('Mantiene una cuenta activa sin exponer membresías ni selección de espacios y revoca la sesión', async () => {
      const loginMulti = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'auditor.multitenant@estudiocontable.ar',
          password: 'Multi_Sueldos_2026!',
        },
      });
      expect(loginMulti.statusCode).toBe(200);
      const multiData = loginMulti.json();
      expect(multiData.hasActiveAccount).toBe(true);
      expect(multiData).not.toHaveProperty('memberships');

      const listOwnCompanies = await app.inject({
        method: 'GET',
        url: '/api/v1/companies',
        headers: { Authorization: `Bearer ${multiData.sessionToken}` },
      });
      expect(listOwnCompanies.statusCode).toBe(200);
      expect(listOwnCompanies.json().companies).toHaveLength(0);

      const workspaceSwitch = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/select-workspace',
        headers: { Authorization: `Bearer ${multiData.sessionToken}` },
        payload: { tenantId: SEED_IDS.TENANT_A },
      });
      expect(workspaceSwitch.statusCode).toBe(404);

      // Cerrar sesión (revocación inmediata)
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { Authorization: `Bearer ${multiData.sessionToken}` },
      });
      expect(logoutRes.statusCode).toBe(200);

      // Intentar reutilizar el token revocado debe devolver 401
      const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/v1/companies',
        headers: { Authorization: `Bearer ${multiData.sessionToken}` },
      });
      expect(afterLogout.statusCode).toBe(401);
    });
  });

  // =========================================================================
  // SUBFASE 2C: CLIENTE WEB Y ALMACENAMIENTO DE SESION
  // =========================================================================
  describe('Subfase 2C: Cliente Web + React 19 y Almacenamiento Seguro de Sesion', () => {
    it('Verifica que el cliente web usa sessionStorage y no incluye dependencias Tauri', () => {
      const credStorePath = path.resolve(
        __dirname,
        '../../../../../apps/desktop/src/lib/credentialStore.ts',
      );
      const tsSource = fs.readFileSync(credStorePath, 'utf8');

      expect(tsSource).toContain('sessionStorage.setItem');
      expect(tsSource).toContain('sessionStorage.getItem');
      expect(tsSource).toContain('sessionStorage.removeItem');
      expect(tsSource).not.toMatch(/localStorage\.(setItem|getItem)/);
      expect(tsSource).not.toContain('@tauri-apps');
    });
  });

  // =========================================================================
  // SUBFASE 2D: BACKUPS COMPLETOS CIFRADOS (AES-256-GCM) Y RESTAURACIÓN VERIFICADA
  // =========================================================================
  describe('Subfase 2D: Backups Completos Cifrados AES-256-GCM y Restauración Comprobada', () => {
    it('Genera un backup cifrado AES-256-GCM, detecta adulteración de 1 byte y restaura con paridad completa en ar_payroll_restore_test', async () => {
      const adminDatabaseUrl = process.env.DATABASE_ADMIN_URL;
      if (!adminDatabaseUrl) {
        throw new Error('Prueba bloqueada: DATABASE_ADMIN_URL debe apuntar a la base local aislada.');
      }
      const adminDatabase = new URL(adminDatabaseUrl);
      if (
        adminDatabase.hostname !== '127.0.0.1'
        || adminDatabase.pathname.slice(1) !== 'ar_payroll_security_audit_20261204'
      ) {
        throw new Error('Prueba bloqueada: solo se permite la base local aislada de auditoría.');
      }

      const testBackupsDir = path.resolve(__dirname, '../../../../../backups/test-run');
      const manifest = createEncryptedFullBackup(testBackupsDir);

      const manifestPath = manifest.encryptedFilePath.replace(/\.dump\.enc$/, '.manifest.json');
      const tamperedPath = `${manifest.encryptedFilePath}.tampered`;
      try {
        expect(fs.existsSync(manifest.encryptedFilePath)).toBe(true);
        expect(manifest.algorithm).toBe('AES-256-GCM');
        expect(manifest.plaintextBytes).toBeGreaterThan(1000);

        const originalCiphertext = fs.readFileSync(manifest.encryptedFilePath);
        const tamperedBuffer = Buffer.from(originalCiphertext);
        tamperedBuffer[Math.floor(tamperedBuffer.length / 2)] ^= 0xff;
        fs.writeFileSync(tamperedPath, tamperedBuffer);

        await expect(
          restoreAndVerifyBackup({
            ...manifest,
            encryptedFilePath: tamperedPath,
          }),
        ).rejects.toThrow(/Fallo de integridad criptográfica AES-256-GCM/);

        const verification = await restoreAndVerifyBackup(manifest);
        expect(verification.plaintextSha256Verified).toBe(true);
        expect(verification.restoredPhysicalTables).toBe(45);
        expect(verification.restoredTenantsCount).toBe(verification.sourceTenantsCount);
        expect(verification.restoredUsersCount).toBe(verification.sourceUsersCount);
        expect(verification.restoredCompaniesCount).toBe(verification.sourceCompaniesCount);
      } finally {
        for (const artifact of [manifest.encryptedFilePath, manifestPath, tamperedPath]) {
          if (fs.existsSync(artifact)) fs.unlinkSync(artifact);
        }
      }
    }, 30000);
  });
});
