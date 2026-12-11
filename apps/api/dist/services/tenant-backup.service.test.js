import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildGlobalUserBackupWorkbook, buildTenantBackupWorkbook, } from './tenant-backup.service.js';
describe('respaldo Excel de cuenta', () => {
    it('limita tenants compartidos a empresas propias y actividad de la cuenta seleccionada', async () => {
        const tenantId = 'tenant-id';
        const userId = 'user-id';
        const companyId = 'company-id';
        const statements = [];
        const query = vi.fn(async (sql, values = []) => {
            statements.push({ sql, values });
            if (sql.includes('FROM public.users') && sql.includes('SELECT id, username')) {
                return {
                    fields: [{ name: 'id' }],
                    rows: [{ id: userId }],
                };
            }
            if (sql.includes('FROM public.tenant_memberships tm')) {
                return {
                    fields: [{ name: 'tenant_id' }, { name: 'status' }],
                    rows: [{ tenant_id: tenantId, status: 'ACTIVE' }],
                };
            }
            if (sql.includes('owner_user_id = $1')) {
                return {
                    fields: [{ name: 'id' }, { name: 'tenant_id' }],
                    rows: [{ id: companyId, tenant_id: tenantId }],
                };
            }
            if (sql.includes('FROM public.tenants tenant')) {
                return { fields: [{ name: 'tenant_id' }], rows: [] };
            }
            return { fields: [], rows: [] };
        });
        await buildGlobalUserBackupWorkbook({ query }, userId, 'Usuario de prueba');
        const employeeQuery = statements.find(({ sql }) => sql.includes('SELECT * FROM public.employees'));
        expect(employeeQuery?.sql).toContain('company_id = ANY($3::UUID[])');
        expect(employeeQuery?.values).toEqual([[tenantId], [], [companyId]]);
        const auditQuery = statements.find(({ sql }) => sql.includes('SELECT * FROM public.audit_logs'));
        expect(auditQuery?.sql).toContain('user_id = $3');
        expect(auditQuery?.values).toEqual([[tenantId], [], userId]);
        const stagingRowsQuery = statements.find(({ sql }) => sql.includes('SELECT * FROM public.import_staging_rows'));
        expect(stagingRowsQuery?.sql).toContain('uploaded_by = $3');
        expect(stagingRowsQuery?.values).toEqual([[tenantId], [], userId]);
        expect(statements.some(({ sql }) => sql.includes('SELECT * FROM public.collective_agreements'))).toBe(false);
    });
    it('no incluye todos los datos de un tenant compartido aunque la membresía esté revocada', async () => {
        const statements = [];
        const query = vi.fn(async (sql, values = []) => {
            statements.push({ sql, values });
            if (sql.includes('FROM public.users') && sql.includes('SELECT id, username')) {
                return { fields: [{ name: 'id' }], rows: [{ id: 'user-id' }] };
            }
            if (sql.includes('FROM public.tenant_memberships tm')) {
                return {
                    fields: [{ name: 'tenant_id' }, { name: 'status' }],
                    rows: [{ tenant_id: 'tenant-id', status: 'REVOKED' }],
                };
            }
            if (sql.includes('owner_user_id = $1')) {
                return { fields: [{ name: 'id' }, { name: 'tenant_id' }], rows: [] };
            }
            if (sql.includes('FROM public.tenants tenant')) {
                return { fields: [{ name: 'tenant_id' }], rows: [] };
            }
            return { fields: [], rows: [] };
        });
        await buildGlobalUserBackupWorkbook({ query }, 'user-id', 'Usuario de prueba');
        const employeeQuery = statements.find(({ sql }) => sql.includes('SELECT * FROM public.employees'));
        expect(employeeQuery?.sql).toContain('company_id = ANY($3::UUID[])');
        expect(employeeQuery?.sql).toContain('tenant_id = ANY($2::UUID[])');
        expect(employeeQuery?.values).toEqual([['tenant-id'], [], []]);
        expect(statements.some(({ sql }) => sql.includes('owner_user_id = $2'))).toBe(false);
    });
    it('exporta el contenido completo solo de tenants sin otros usuarios miembros', async () => {
        const tenantId = 'tenant-private';
        const query = vi.fn(async (sql, values = []) => {
            if (sql.includes('FROM public.users') && sql.includes('SELECT id, username')) {
                return { fields: [{ name: 'id' }], rows: [{ id: 'user-id' }] };
            }
            if (sql.includes('FROM public.tenant_memberships tm')) {
                return {
                    fields: [{ name: 'tenant_id' }, { name: 'status' }],
                    rows: [{ tenant_id: tenantId, status: 'REVOKED' }],
                };
            }
            if (sql.includes('owner_user_id = $1')) {
                return { fields: [{ name: 'id' }, { name: 'tenant_id' }], rows: [] };
            }
            if (sql.includes('FROM public.tenants tenant')) {
                return {
                    fields: [{ name: 'tenant_id' }],
                    rows: [{ tenant_id: tenantId }],
                };
            }
            return { fields: [], rows: [] };
        });
        await buildGlobalUserBackupWorkbook({ query }, 'user-id', 'Usuario de prueba');
        const employeeCall = query.mock.calls.find(([sql]) => sql.includes('SELECT * FROM public.employees'));
        expect(employeeCall?.[0]).toContain('tenant_id = ANY($2::UUID[])');
        expect(employeeCall?.[1]).toEqual([[tenantId], [tenantId], []]);
    });
    it('exporta datos propios, oculta el contexto interno y excluye credenciales', async () => {
        const tenantId = 'tenant-1';
        const statements = [];
        const query = vi.fn(async (sql, values = []) => {
            statements.push({ sql, values });
            const fields = [
                { name: 'id' },
                { name: 'tenant_id' },
                { name: 'password_hash' },
                { name: 'token_hash' },
                { name: 'settings' },
            ];
            return {
                rows: [{
                        id: 'record-1',
                        tenant_id: tenantId,
                        password_hash: 'must-not-appear',
                        token_hash: 'also-must-not-appear',
                        settings: { apiKey: 'nested-secret', visible: 'retained' },
                    }],
                fields,
            };
        });
        const buffer = await buildTenantBackupWorkbook({ query }, tenantId, 'Contador A');
        const archive = await JSZip.loadAsync(new Uint8Array(buffer));
        const text = (await Promise.all(Object.values(archive.files)
            .filter((file) => !file.dir)
            .map((file) => file.async('string')))).join('|');
        expect(text).toContain('Contador A');
        expect(text).not.toContain('Espacio de trabajo');
        expect(text).not.toContain('ID del espacio');
        expect(text).toContain('[REDACTADO]');
        expect(text).not.toContain('password_hash');
        expect(text).not.toContain('token_hash');
        expect(text).not.toContain('must-not-appear');
        expect(text).not.toContain('also-must-not-appear');
        expect(text).not.toContain('nested-secret');
        expect(statements.every(({ values }) => values[0] === tenantId)).toBe(true);
        expect(statements.find(({ sql }) => sql.includes('FROM public.users'))?.sql).not.toContain('SELECT *');
    });
});
