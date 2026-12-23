import crypto from 'node:crypto';
import pg from 'pg';
import type {
  CreateManagedUserRequestDto,
  UpdateManagedUserRequestDto,
} from '@ar-payroll/contracts';
import { adminPool, AuthenticationError, type ActivatedSessionContext } from '../db/pool.js';
import { hashPassword } from './password.js';
import { assertGlobalAdmin } from './global-admin-identity.js';
import {
  buildGlobalUserBackupWorkbook,
  createGlobalUserBackupFilename,
  tenantBackupMimeType,
} from './tenant-backup.service.js';

export interface GlobalUserRecord {
  id: string;
  username: string;
  full_name: string;
  email: string;
  status: string;
  created_at: string;
  last_login_at: string | null;
}

function generateTemporaryPassword(): string {
  const uppercase = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lowercase = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*+-=?';
  const allCharacters = `${uppercase}${lowercase}${digits}${symbols}`;
  const requiredCharacters = [
    uppercase[crypto.randomInt(uppercase.length)],
    lowercase[crypto.randomInt(lowercase.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  const characters = [
    ...requiredCharacters,
    ...Array.from({ length: 20 }, () => allCharacters[crypto.randomInt(allCharacters.length)]),
  ];

  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swapIndex = crypto.randomInt(index + 1);
    [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
  }
  return characters.join('');
}

export interface TenantPurgeForeignKey {
  childTable: string;
  parentTable: string;
}

export function buildTenantPurgeOrder(
  tableNames: string[],
  foreignKeys: TenantPurgeForeignKey[],
): string[] {
  const tables = [...new Set(tableNames)].sort();
  const tableSet = new Set(tables);
  const childrenByParent = new Map<string, Set<string>>();

  for (const table of tables) childrenByParent.set(table, new Set());
  for (const foreignKey of foreignKeys) {
    if (
      foreignKey.childTable !== foreignKey.parentTable &&
      tableSet.has(foreignKey.childTable) &&
      tableSet.has(foreignKey.parentTable)
    ) {
      childrenByParent.get(foreignKey.parentTable)?.add(foreignKey.childTable);
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: string[] = [];
  const visit = (table: string): void => {
    if (visited.has(table)) return;
    if (visiting.has(table)) {
      throw new AuthenticationError(
        'No se puede eliminar la cuenta: se detectó una dependencia cíclica entre sus datos.',
        409,
      );
    }
    visiting.add(table);
    for (const child of [...(childrenByParent.get(table) ?? [])].sort()) visit(child);
    visiting.delete(table);
    visited.add(table);
    ordered.push(table);
  };

  for (const table of tables) visit(table);
  return ordered;
}

export class GlobalAdminService {
  async listUsers(
    actor: ActivatedSessionContext,
    search: string,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<GlobalUserRecord[]> {
    assertGlobalAdmin(actor);
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<GlobalUserRecord>(
        `SELECT id, username, full_name, email, status, created_at, last_login_at
           FROM public.users
          WHERE deleted_at IS NULL
            AND ($1 = ''
             OR username ILIKE '%' || $1 || '%'
             OR full_name ILIKE '%' || $1 || '%'
             OR email ILIKE '%' || $1 || '%')
          ORDER BY created_at DESC, id`,
        [search.trim()],
      );
      await this.writeAudit(client, actor, null, 'GLOBAL_USER_LIST', { search: search.trim() }, request);
      await client.query('COMMIT');
      return result.rows;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async createUser(
    actor: ActivatedSessionContext,
    input: CreateManagedUserRequestDto,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ id: string; username: string; full_name: string; email: string }> {
    assertGlobalAdmin(actor);
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        user_id: string;
        tenant_id: string;
        membership_id: string;
      }>(
        `SELECT * FROM auth_internal.request_user_registration(
           $1::VARCHAR, $2::VARCHAR, $3::VARCHAR, $4::TEXT
         )`,
        [
          input.firstName,
          input.lastName,
          input.username,
          hashPassword(input.password),
        ],
      );
      const created = result.rows[0];
      if (!created) throw new Error('La base de datos no devolvió la cuenta creada.');
      await this.writeAudit(client, actor, created.user_id, 'GLOBAL_USER_CREATE', {
        username: input.username,
        tenantId: created.tenant_id,
      }, request);
      const user = await client.query<{
        id: string;
        username: string;
        full_name: string;
        email: string;
      }>(
        `SELECT id, username, full_name, email
           FROM public.users
          WHERE id = $1`,
        [created.user_id],
      );
      await client.query('COMMIT');
      const row = user.rows[0];
      if (!row) throw new Error('La cuenta creada no pudo volver a consultarse.');
      return row;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof pg.DatabaseError && error.message.includes('USERNAME_ALREADY_EXISTS')) {
        throw new AuthenticationError('Ese nombre de usuario ya está registrado.', 409);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async updateUser(
    actor: ActivatedSessionContext,
    userId: string,
    input: UpdateManagedUserRequestDto,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ id: string; username: string; full_name: string; email: string }> {
    assertGlobalAdmin(actor);
    if (userId === actor.userId) {
      throw new AuthenticationError('No podés modificar los datos de tu cuenta administradora desde este panel.', 400);
    }

    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        id: string;
        username: string;
        full_name: string;
        email: string;
      }>(
        `UPDATE public.users
            SET username = LOWER(TRIM($2)),
                full_name = TRIM($3),
                email = LOWER(TRIM($2)) || '@local.ar',
                updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL
          RETURNING id, username, full_name, email`,
        [userId, input.username, input.fullName],
      );
      const user = result.rows[0];
      if (!user) throw new AuthenticationError('No existe la cuenta solicitada.', 404);
      await this.writeAudit(client, actor, userId, 'GLOBAL_USER_PROFILE_UPDATE', {
        username: user.username,
        fullName: user.full_name,
      }, request);
      await client.query('COMMIT');
      return user;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof pg.DatabaseError && error.code === '23505') {
        throw new AuthenticationError('Ese nombre de usuario ya está registrado.', 409);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteUser(
    actor: ActivatedSessionContext,
    userId: string,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ deleted: true; archived: boolean; deletedTenantCount: number; deletedRowCount: number }> {
    assertGlobalAdmin(actor);
    if (userId === actor.userId) {
      throw new AuthenticationError('No podés eliminar tu propia cuenta administradora.', 400);
    }

    const client = await adminPool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      const userResult = await client.query<{ id: string; username: string; deleted_at: Date | null }>(
        'SELECT id, username, deleted_at FROM public.users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const target = userResult.rows[0];
      if (!target || target.deleted_at) throw new AuthenticationError('No existe la cuenta solicitada.', 404);

      const tenantsResult = await client.query<{ id: string }>(
        `SELECT tenant_id AS id
           FROM public.tenant_memberships
          WHERE user_id = $1
         UNION
         SELECT tenant_id AS id
           FROM public.companies
          WHERE owner_user_id = $1`,
        [userId],
      );
      const tenantIds = tenantsResult.rows.map((row) => row.id);
      if (tenantIds.length > 0) {
        await client.query(
          'SELECT id FROM public.tenants WHERE id = ANY($1::UUID[]) FOR UPDATE',
          [tenantIds],
        );
        const sharedTenant = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id
             FROM public.tenant_memberships
            WHERE tenant_id = ANY($1::UUID[])
              AND user_id <> $2
            LIMIT 1`,
          [tenantIds, userId],
        );
        if (sharedTenant.rows[0]) {
          throw new AuthenticationError(
            'No se puede eliminar esta cuenta porque uno o más tenants también tienen otros usuarios. No se eliminó ningún dato.',
            409,
          );
        }

        const protectedData = await client.query<{
          audit_logs: boolean;
          approved_payrolls: boolean;
          approved_payslips: boolean;
          immutable_payslip_versions: boolean;
          immutable_documents: boolean;
        }>(
          `SELECT
             EXISTS (
               SELECT 1 FROM public.audit_logs
                WHERE tenant_id = ANY($1::UUID[])
             ) AS audit_logs,
             EXISTS (
               SELECT 1 FROM public.payrolls
                WHERE tenant_id = ANY($1::UUID[])
                  AND (is_immutable = true OR status IN ('APPROVED', 'RECTIFIED'))
             ) AS approved_payrolls,
             EXISTS (
               SELECT 1 FROM public.payslips
                WHERE tenant_id = ANY($1::UUID[])
                  AND status IN ('APPROVED', 'ISSUED', 'RECTIFIED')
             ) AS approved_payslips,
             EXISTS (
               SELECT 1 FROM public.payslip_versions
                WHERE tenant_id = ANY($1::UUID[])
                  AND is_immutable = true
             ) AS immutable_payslip_versions,
             EXISTS (
               SELECT 1 FROM public.documents
                WHERE tenant_id = ANY($1::UUID[])
                  AND is_immutable = true
             ) AS immutable_documents`,
          [tenantIds],
        );
        const protection = protectedData.rows[0];
        if (
          protection.audit_logs ||
          protection.approved_payrolls ||
          protection.approved_payslips ||
          protection.immutable_payslip_versions ||
          protection.immutable_documents
        ) {
          throw new AuthenticationError(
            'No se puede eliminar físicamente esta cuenta porque sus tenants contienen registros de auditoría o información contable/documental inmutable. No se eliminó ningún dato.',
            409,
          );
        }
      }

      const references = await client.query<{
        table_name: string;
        column_name: string;
        has_tenant_id: boolean;
        single_column: boolean;
      }>(
        `SELECT child.relname AS table_name,
                user_column.attname AS column_name,
                EXISTS (
                  SELECT 1
                    FROM pg_attribute tenant_column
                   WHERE tenant_column.attrelid = child.oid
                     AND tenant_column.attname = 'tenant_id'
                     AND tenant_column.attnum > 0
                     AND NOT tenant_column.attisdropped
                ) AS has_tenant_id,
                cardinality(constraint_row.conkey) = 1 AS single_column
           FROM pg_constraint constraint_row
           JOIN pg_class child ON child.oid = constraint_row.conrelid
           JOIN pg_namespace schema_row ON schema_row.oid = child.relnamespace
           JOIN LATERAL unnest(constraint_row.conkey) AS key_column(attnum) ON true
           JOIN pg_attribute user_column
             ON user_column.attrelid = child.oid
            AND user_column.attnum = key_column.attnum
          WHERE constraint_row.contype = 'f'
            AND constraint_row.confrelid = 'public.users'::regclass
            AND schema_row.nspname = 'public'
          ORDER BY child.relname, user_column.attname`,
      );

      const tenantTablesResult = await client.query<{ table_name: string }>(
        `SELECT column_row.table_name
           FROM information_schema.columns column_row
           JOIN information_schema.tables table_row
             ON table_row.table_schema = column_row.table_schema
            AND table_row.table_name = column_row.table_name
          WHERE column_row.table_schema = 'public'
            AND column_row.column_name = 'tenant_id'
            AND table_row.table_type = 'BASE TABLE'
          ORDER BY column_row.table_name`,
      );
      const tenantTables = tenantTablesResult.rows.map((row) => row.table_name);
      const tenantTableSet = new Set(tenantTables);
      const foreignKeysResult = await client.query<TenantPurgeForeignKey>(
        `SELECT child.relname AS "childTable", parent.relname AS "parentTable"
           FROM pg_constraint constraint_row
           JOIN pg_class child ON child.oid = constraint_row.conrelid
           JOIN pg_namespace schema_row ON schema_row.oid = child.relnamespace
           JOIN pg_class parent ON parent.oid = constraint_row.confrelid
          WHERE constraint_row.contype = 'f'
            AND schema_row.nspname = 'public'
            AND parent.relnamespace = 'public'::regnamespace`,
      );
      const purgeOrder = buildTenantPurgeOrder(
        tenantTables,
        foreignKeysResult.rows.filter((foreignKey) =>
          tenantTableSet.has(foreignKey.childTable) &&
          tenantTableSet.has(foreignKey.parentTable)),
      );
      const selfReferencesResult = await client.query<{
        table_name: string;
        column_name: string;
        nullable: boolean;
      }>(
        `SELECT child.relname AS table_name,
                reference_column.attname AS column_name,
                NOT reference_column.attnotnull AS nullable
           FROM pg_constraint constraint_row
           JOIN pg_class child ON child.oid = constraint_row.conrelid
           JOIN pg_namespace schema_row ON schema_row.oid = child.relnamespace
           JOIN LATERAL unnest(constraint_row.conkey) AS key_column(attnum) ON true
           JOIN pg_attribute reference_column
             ON reference_column.attrelid = child.oid
            AND reference_column.attnum = key_column.attnum
          WHERE constraint_row.contype = 'f'
            AND constraint_row.conrelid = constraint_row.confrelid
            AND cardinality(constraint_row.conkey) = 1
            AND schema_row.nspname = 'public'
            AND child.relname = ANY($1::TEXT[])
          ORDER BY child.relname, reference_column.attname`,
        [tenantTables],
      );

      let deletedRowCount = 0;
      const sessions = await client.query(
        'DELETE FROM public.sessions WHERE user_id = $1',
        [userId],
      );
      deletedRowCount += sessions.rowCount ?? 0;

      for (const reference of references.rows) {
        if (!reference.single_column) {
          throw new AuthenticationError(
            `No se puede eliminar la cuenta: hay una relación compuesta en ${reference.table_name}. No se modificó ningún dato.`,
            409,
          );
        }
        if (
          (reference.table_name === 'sessions' && reference.column_name === 'user_id') ||
          (reference.table_name === 'tenant_memberships' && reference.column_name === 'user_id')
        ) {
          continue;
        }
        if (
          reference.table_name === 'tenant_memberships' &&
          reference.column_name === 'invited_by'
        ) {
          await client.query(
            `UPDATE public.tenant_memberships
                SET invited_by = NULL
              WHERE invited_by = $1
                AND NOT (tenant_id = ANY($2::UUID[]))`,
            [userId, tenantIds],
          );
          continue;
        }
        if (
          reference.table_name === 'global_admin_audit_logs' &&
          reference.column_name === 'target_user_id'
        ) {
          await client.query(
            `UPDATE public.global_admin_audit_logs
                SET target_user_id = NULL,
                    metadata = '{"targetRedacted":true}'::jsonb
              WHERE target_user_id = $1`,
            [userId],
          );
          continue;
        }

        const tableName = reference.table_name;
        const columnName = reference.column_name;
        if (!/^[a-z_][a-z0-9_]*$/.test(tableName) || !/^[a-z_][a-z0-9_]*$/.test(columnName)) {
          throw new Error('Se encontró un identificador de base de datos inválido.');
        }
        const outsideTenantCondition = reference.has_tenant_id
          ? 'AND (tenant_id IS NULL OR NOT (tenant_id = ANY($2::UUID[])))'
          : '';
        const values = reference.has_tenant_id ? [userId, tenantIds] : [userId];
        const outsideReference = await client.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM public."${tableName}"
              WHERE "${columnName}" = $1
              ${outsideTenantCondition}
           ) AS exists`,
          values,
        );
        if (outsideReference.rows[0]?.exists) {
          throw new AuthenticationError(
            `No se puede eliminar la cuenta porque conserva registros relacionados en ${tableName}, fuera de tenants que puedan eliminarse de forma segura. No se modificó ningún dato.`,
            409,
          );
        }
      }

      for (const reference of selfReferencesResult.rows) {
        if (
          !/^[a-z_][a-z0-9_]*$/.test(reference.table_name) ||
          !/^[a-z_][a-z0-9_]*$/.test(reference.column_name)
        ) {
          throw new Error('Se encontró un identificador de base de datos inválido.');
        }
        if (!reference.nullable) {
          const selfDependency = await client.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1
                 FROM public."${reference.table_name}"
                WHERE tenant_id = ANY($1::UUID[])
                  AND "${reference.column_name}" IS NOT NULL
             ) AS exists`,
            [tenantIds],
          );
          if (selfDependency.rows[0]?.exists) {
            throw new AuthenticationError(
              `No se puede eliminar la cuenta: ${reference.table_name} contiene una dependencia propia no anulable. No se modificó ningún dato.`,
              409,
            );
          }
          continue;
        }
        await client.query(
          `UPDATE public."${reference.table_name}"
              SET "${reference.column_name}" = NULL
            WHERE tenant_id = ANY($1::UUID[])
              AND "${reference.column_name}" IS NOT NULL`,
          [tenantIds],
        );
      }

      for (const tableName of purgeOrder) {
        if (!/^[a-z_][a-z0-9_]*$/.test(tableName)) {
          throw new Error('Se encontró un identificador de base de datos inválido.');
        }
        const result = await client.query(
          `DELETE FROM public."${tableName}" WHERE tenant_id = ANY($1::UUID[])`,
          [tenantIds],
        );
        deletedRowCount += result.rowCount ?? 0;
      }
      if (tenantIds.length > 0) {
        const tenants = await client.query(
          'DELETE FROM public.tenants WHERE id = ANY($1::UUID[])',
          [tenantIds],
        );
        deletedRowCount += tenants.rowCount ?? 0;
      }

      const deleted = await client.query(
        'DELETE FROM public.users WHERE id = $1',
        [userId],
      );
      if (deleted.rowCount !== 1) {
        throw new AuthenticationError('No existe la cuenta solicitada.', 404);
      }
      deletedRowCount += 1;
      await this.writeAudit(client, actor, null, 'GLOBAL_USER_PERMANENT_DELETE', {
        deleted: true,
        deletedTenantCount: tenantIds.length,
        deletedRowCount,
      }, request);
      await client.query('COMMIT');
      return {
        deleted: true,
        archived: false,
        deletedTenantCount: tenantIds.length,
        deletedRowCount,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof pg.DatabaseError && error.code === '40001') {
        throw new AuthenticationError(
          'La cuenta o sus datos cambiaron durante la operación. No se eliminó ningún dato; volvé a intentarlo.',
          409,
        );
      }
      const mustArchive =
        (error instanceof AuthenticationError && error.statusCode === 409) ||
        (error instanceof pg.DatabaseError &&
          (error.code === '23503' || error.message.includes('IMMUTABILITY_VIOLATION')));
      if (mustArchive) {
        return await this.archiveUser(client, actor, userId, request);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async archiveUser(
    client: pg.PoolClient,
    actor: ActivatedSessionContext,
    userId: string,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ deleted: true; archived: true; deletedTenantCount: 0; deletedRowCount: 0 }> {
    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      const target = await client.query<{ id: string; deleted_at: Date | null }>(
        'SELECT id, deleted_at FROM public.users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      if (!target.rows[0] || target.rows[0].deleted_at) {
        throw new AuthenticationError('No existe la cuenta solicitada.', 404);
      }

      const suffix = userId.replace(/-/g, '');
      await client.query(
        `UPDATE public.users
            SET username = $2,
                email = $3,
                full_name = 'Cuenta eliminada',
                password_hash = $4,
                status = 'SUSPENDED',
                failed_login_attempts = 0,
                locked_until = NULL,
                deleted_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [
          userId,
          `deleted_${suffix}`,
          `deleted+${userId}@deleted.invalid`,
          hashPassword(crypto.randomBytes(32).toString('hex')),
        ],
      );
      await client.query(
        `UPDATE public.sessions
            SET revoked_at = COALESCE(revoked_at, now()),
                revoked_reason = 'GLOBAL_ADMIN_ACCOUNT_DELETED'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query(
        `UPDATE public.tenant_memberships
            SET status = 'REVOKED', is_default = false, updated_at = now()
          WHERE user_id = $1 AND status <> 'REVOKED'`,
        [userId],
      );
      await this.writeAudit(client, actor, userId, 'GLOBAL_USER_ARCHIVE', {
        accountAnonymized: true,
        protectedRecordsPreserved: true,
      }, request);
      await client.query('COMMIT');
      return {
        deleted: true,
        archived: true,
        deletedTenantCount: 0,
        deletedRowCount: 0,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async setUserStatus(
    actor: ActivatedSessionContext,
    userId: string,
    status: 'ACTIVE' | 'SUSPENDED',
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ id: string; status: string }> {
    assertGlobalAdmin(actor);
    if (userId === actor.userId && status === 'SUSPENDED') {
      throw new AuthenticationError('No podés desactivar tu propia cuenta administradora.', 400);
    }

    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ id: string; status: string }>(
        `UPDATE public.users
            SET status = $2, failed_login_attempts = 0, locked_until = NULL, updated_at = now()
          WHERE id = $1
            AND deleted_at IS NULL
          RETURNING id, status`,
        [userId, status],
      );
      const user = result.rows[0];
      if (!user) throw new AuthenticationError('No existe la cuenta solicitada.', 404);
      if (status === 'SUSPENDED') {
        await client.query(
          `UPDATE public.sessions
              SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'GLOBAL_ADMIN_DEACTIVATED'
            WHERE user_id = $1 AND revoked_at IS NULL`,
          [userId],
        );
      }
      await this.writeAudit(client, actor, userId, 'GLOBAL_USER_STATUS_CHANGE', {
        status,
      }, request);
      await client.query('COMMIT');
      return user;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async resetPassword(
    actor: ActivatedSessionContext,
    userId: string,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ temporaryPassword: string }> {
    assertGlobalAdmin(actor);
    if (userId === actor.userId) {
      throw new AuthenticationError('Usá el cambio de contraseña de tu cuenta para actualizar tu acceso.', 400);
    }
    const temporaryPassword = generateTemporaryPassword();
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ id: string }>(
        `UPDATE public.users
            SET password_hash = $2, must_change_password = true,
                failed_login_attempts = 0, locked_until = NULL, updated_at = now()
          WHERE id = $1
            AND deleted_at IS NULL
          RETURNING id`,
        [userId, hashPassword(temporaryPassword)],
      );
      if (!result.rows[0]) throw new AuthenticationError('No existe la cuenta solicitada.', 404);
      await client.query(
        `UPDATE public.sessions
            SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'GLOBAL_ADMIN_PASSWORD_RESET'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await this.writeAudit(client, actor, userId, 'GLOBAL_USER_PASSWORD_RESET', {}, request);
      await client.query('COMMIT');
      return { temporaryPassword };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async approvePendingUser(
    actor: ActivatedSessionContext,
    userId: string,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ approved_user_id: string; membership_status: string }> {
    assertGlobalAdmin(actor);
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const membership = await client.query<{ id: string; tenant_id: string }>(
        `SELECT tm.id, tm.tenant_id
           FROM public.tenant_memberships tm
           JOIN public.roles r ON r.id = tm.role_id
          WHERE tm.user_id = $1 AND tm.status = 'PENDING' AND r.code = 'ADMIN'
            AND EXISTS (
              SELECT 1 FROM public.users u
               WHERE u.id = tm.user_id AND u.deleted_at IS NULL
            )
          ORDER BY tm.created_at
          LIMIT 1`,
        [userId],
      );
      const pending = membership.rows[0];
      if (!pending) throw new AuthenticationError('No existe una solicitud pendiente para esa cuenta.', 404);
      await client.query(
        `UPDATE public.tenant_memberships SET status = 'ACTIVE' WHERE id = $1`,
        [pending.id],
      );
      await client.query(
        `UPDATE public.users
            SET status = 'ACTIVE', updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [userId],
      );
      await client.query(
        `UPDATE public.sessions
            SET active_tenant_id = $2, membership_id = $3
          WHERE user_id = $1 AND active_tenant_id IS NULL AND membership_id IS NULL
            AND revoked_at IS NULL`,
        [userId, pending.tenant_id, pending.id],
      );
      await this.writeAudit(client, actor, userId, 'GLOBAL_USER_ACCESS_APPROVED', {
        tenantId: pending.tenant_id,
      }, request);
      await client.query('COMMIT');
      return { approved_user_id: userId, membership_status: 'ACTIVE' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async exportUser(
    actor: ActivatedSessionContext,
    userId: string,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<{ content: Buffer; filename: string; mimeType: string }> {
    assertGlobalAdmin(actor);
    const client = await adminPool.connect();
    const generatedAt = new Date();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const user = await client.query<{ id: string; username: string; full_name: string }>(
        'SELECT id, username, full_name FROM public.users WHERE id = $1 AND deleted_at IS NULL',
        [userId],
      );
      const target = user.rows[0];
      if (!target) throw new AuthenticationError('No existe la cuenta solicitada.', 404);
      const content = await buildGlobalUserBackupWorkbook(client, target.id, target.full_name);
      const filename = createGlobalUserBackupFilename(target.username, generatedAt);
      await this.writeAudit(client, actor, userId, 'GLOBAL_USER_EXCEL_EXPORT', {
        fileName: filename,
        sizeBytes: content.length,
      }, request);
      await client.query('COMMIT');
      return {
        content,
        filename,
        mimeType: tenantBackupMimeType,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async writeAudit(
    client: pg.PoolClient,
    actor: ActivatedSessionContext,
    targetUserId: string | null,
    action: string,
    metadata: Record<string, unknown>,
    request: { ipAddress: string; userAgent: string | null },
  ): Promise<void> {
    await client.query(
      `INSERT INTO public.global_admin_audit_logs
         (actor_user_id, target_user_id, action, outcome, metadata, ip_address, user_agent)
       VALUES ($1, $2, $3, 'SUCCESS', $4::jsonb, $5, $6)`,
      [
        actor.userId,
        targetUserId,
        action,
        JSON.stringify(metadata),
        request.ipAddress,
        request.userAgent,
      ],
    );
  }
}

export const globalAdminService = new GlobalAdminService();
