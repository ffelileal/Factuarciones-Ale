import { describe, expect, it, vi } from 'vitest';
import { CompanyHasRelatedDataError, CompanyService, } from './company.service.js';
const context = {
    sessionId: 'session-id',
    userId: 'user-id',
    userEmail: 'owner@example.test',
    userFullName: 'Owner',
    activeTenantId: 'tenant-id',
    tenantName: 'Workspace',
    tenantSlug: 'workspace',
    membershipId: 'membership-id',
    roleCode: 'OWNER',
};
describe('eliminación de empresas vacías', () => {
    it('audita y elimina la empresa y sus registros estructurales iniciales', async () => {
        const query = vi
            .fn()
            .mockResolvedValueOnce({
            rows: [{ id: 'company-id', cuit: '30123456789', legal_name: 'Empresa' }],
        })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValue({ rows: [], rowCount: 1 });
        const service = new CompanyService();
        const result = await service.deleteEmptyCompany({ query }, context, 'company-id', '192.0.2.1');
        expect(result).toEqual({
            id: 'company-id',
            cuit: '30123456789',
            legalName: 'Empresa',
        });
        describe('propiedad de empresas', () => {
            it('asigna la empresa nueva al usuario autenticado sin cambiar created_by', async () => {
                const query = vi
                    .fn()
                    .mockResolvedValueOnce({ rows: [], rowCount: 0 })
                    .mockResolvedValueOnce({
                    rows: [{
                            id: 'company-id',
                            tenant_id: 'tenant-id',
                            cuit: '30123456789',
                            is_active: true,
                            updated_at: new Date('2026-01-01T00:00:00.000Z'),
                        }],
                })
                    .mockResolvedValue({ rows: [], rowCount: 1 });
                const service = new CompanyService();
                const input = {
                    cuit: '30123456789',
                    legalName: 'Empresa',
                };
                await service.createCompany({ query }, context, input);
                expect(query.mock.calls[1][0]).toContain('owner_user_id');
                expect(query.mock.calls[1][0]).toContain('created_by');
                expect(query.mock.calls[1][1]).toEqual(['tenant-id', '30123456789', 'user-id']);
            });
        });
        expect(query).toHaveBeenCalledTimes(7);
        expect(query.mock.calls[0][1]).toEqual(['tenant-id', 'company-id']);
        expect(query.mock.calls[1][1]).toEqual(['tenant-id', 'company-id']);
        expect(query.mock.calls[2][0]).toContain("'COMPANY_PERMANENTLY_DELETED'");
        expect(query.mock.calls[3][0]).toContain('DELETE FROM public.company_agreements');
        expect(query.mock.calls[4][0]).toContain('DELETE FROM public.company_branches');
        expect(query.mock.calls[5][0]).toContain('DELETE FROM public.company_versions');
        expect(query.mock.calls[6][0]).toContain('DELETE FROM public.companies');
    });
    it('rechaza la eliminación si la empresa conserva datos asociados', async () => {
        const query = vi
            .fn()
            .mockResolvedValueOnce({
            rows: [{ id: 'company-id', cuit: '30123456789', legal_name: 'Empresa' }],
        })
            .mockResolvedValueOnce({ rows: [{ record_type: 'liquidaciones' }] });
        const service = new CompanyService();
        await expect(service.deleteEmptyCompany({ query }, context, 'company-id')).rejects.toBeInstanceOf(CompanyHasRelatedDataError);
        expect(query).toHaveBeenCalledTimes(2);
    });
    it('impide que un usuario VIEWER elimine empresas', async () => {
        const query = vi.fn();
        const service = new CompanyService();
        await expect(service.deleteEmptyCompany({ query }, { ...context, roleCode: 'VIEWER' }, 'company-id')).rejects.toMatchObject({ statusCode: 403 });
        expect(query).not.toHaveBeenCalled();
    });
});
