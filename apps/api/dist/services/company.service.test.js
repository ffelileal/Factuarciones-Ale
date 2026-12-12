import { CompanyCbuSchema, CreateCompanyRequestSchema, UpdateCompanyRequestSchema, } from '@ar-payroll/contracts';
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
describe('CBU de empresa', () => {
    it('normaliza espacios, conserva ceros iniciales y exige 22 dígitos', () => {
        expect(CompanyCbuSchema.parse('00 123456 7890 123456 7890')).toBe('0012345678901234567890');
        expect(CompanyCbuSchema.safeParse('001234567890123456789').success).toBe(false);
        expect(CompanyCbuSchema.safeParse('00123456789012345678901').success).toBe(false);
        expect(CompanyCbuSchema.safeParse('00123456789A1234567890').success).toBe(false);
    });
    it('exige CBU al crear y permite omitirlo en actualizaciones de clientes existentes', () => {
        expect(CreateCompanyRequestSchema.safeParse({
            cuit: '30698448411',
            legalName: 'Empresa',
        }).success).toBe(false);
        expect(UpdateCompanyRequestSchema.safeParse({
            legalName: 'Empresa actualizada',
        }).success).toBe(true);
        expect(UpdateCompanyRequestSchema.safeParse({
            cbu: '001234567890123456789',
        }).success).toBe(false);
    });
});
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
        expect(query).toHaveBeenCalledTimes(7);
        expect(query.mock.calls[0][1]).toEqual(['tenant-id', 'company-id']);
        expect(query.mock.calls[1][1]).toEqual(['tenant-id', 'company-id']);
        expect(query.mock.calls[2][0]).toContain("'COMPANY_PERMANENTLY_DELETED'");
        expect(query.mock.calls[3][0]).toContain('DELETE FROM public.company_agreements');
        expect(query.mock.calls[4][0]).toContain('DELETE FROM public.company_branches');
        expect(query.mock.calls[5][0]).toContain('DELETE FROM public.company_versions');
        expect(query.mock.calls[6][0]).toContain('DELETE FROM public.companies');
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
                cuit: '30698448411',
                legalName: 'Empresa',
                cbu: '00 123456 7890 123456 7890',
            };
            await service.createCompany({ query }, context, input);
            expect(query.mock.calls[1][0]).toContain('owner_user_id');
            expect(query.mock.calls[1][0]).toContain('created_by');
            expect(query.mock.calls[1][1]).toEqual(['tenant-id', '30698448411', 'user-id']);
            expect(query.mock.calls[2][0]).toContain('cbu');
            expect(query.mock.calls[2][1][0]).toBe('tenant-id');
            expect(query.mock.calls[2][1][15]).toBe('0012345678901234567890');
        });
        it('agrega el CBU a una nueva versión de un cliente existente sin CBU', async () => {
            const query = vi
                .fn()
                .mockResolvedValueOnce({
                rows: [{
                        id: 'company-id',
                        cuit: '30698448411',
                        current_version: 1,
                        is_active: true,
                        legal_name: 'Empresa',
                        trade_name: null,
                        person_type: 'JURIDICA',
                        company_type: 'Sociedad Comercial',
                        main_activity: 'Industria',
                        arca_activity_code: '293011',
                        vat_condition: 'Responsable Inscripto',
                        fiscal_address: 'Calle 1',
                        locality: 'Córdoba',
                        province: 'Córdoba',
                        postal_code: '5000',
                        phone: null,
                        email: 'empresa@example.test',
                        cbu: null,
                        art_name: 'ART',
                        art_aliquot_pct: '3.5',
                        art_fixed_amount: '1100',
                    }],
                rowCount: 1,
            })
                .mockResolvedValue({ rows: [], rowCount: 1 });
            const service = new CompanyService();
            await service.updateCompany({ query }, context, 'company-id', { cbu: '00 123456 7890 123456 7890' });
            expect(query.mock.calls[2][0]).toContain('cbu');
            expect(query.mock.calls[2][1][0]).toBe('tenant-id');
            expect(query.mock.calls[2][1][16]).toBe('0012345678901234567890');
        });
        it('conserva el CBU vacío al editar otro dato de un cliente histórico', async () => {
            const query = vi
                .fn()
                .mockResolvedValueOnce({
                rows: [{
                        id: 'company-id',
                        cuit: '30698448411',
                        current_version: 1,
                        is_active: true,
                        legal_name: 'Empresa',
                        trade_name: null,
                        person_type: 'JURIDICA',
                        company_type: 'Sociedad Comercial',
                        main_activity: 'Industria',
                        arca_activity_code: '293011',
                        vat_condition: 'Responsable Inscripto',
                        fiscal_address: 'Calle 1',
                        locality: 'Córdoba',
                        province: 'Córdoba',
                        postal_code: '5000',
                        phone: null,
                        email: 'empresa@example.test',
                        cbu: null,
                        art_name: 'ART',
                        art_aliquot_pct: '3.5',
                        art_fixed_amount: '1100',
                    }],
                rowCount: 1,
            })
                .mockResolvedValue({ rows: [], rowCount: 1 });
            const service = new CompanyService();
            await service.updateCompany({ query }, context, 'company-id', { legalName: 'Empresa actualizada' });
            expect(query.mock.calls[2][1][0]).toBe('tenant-id');
            expect(query.mock.calls[2][1][16]).toBeNull();
        });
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
