import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildTenantBackupWorkbook } from './tenant-backup.service.js';
describe('respaldo Excel de cuenta', () => {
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
