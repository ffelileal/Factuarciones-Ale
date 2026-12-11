import { describe, expect, it } from 'vitest';
import { UpdateManagedUserRequestSchema } from '@ar-payroll/contracts';
import { buildTenantPurgeOrder } from './global-admin.service.js';
describe('orden seguro de purga de tenants', () => {
    it('elimina primero las tablas dependientes y conserva tablas ajenas al tenant', () => {
        const order = buildTenantPurgeOrder(['tenants_data', 'companies', 'employees'], [
            { childTable: 'employees', parentTable: 'companies' },
            { childTable: 'companies', parentTable: 'tenants_data' },
            { childTable: 'global_catalog', parentTable: 'companies' },
        ]);
        expect(order.indexOf('employees')).toBeLessThan(order.indexOf('companies'));
        expect(order.indexOf('companies')).toBeLessThan(order.indexOf('tenants_data'));
        expect(order).not.toContain('global_catalog');
    });
    it('rechaza ciclos de dependencias para evitar una purga parcial', () => {
        expect(() => buildTenantPurgeOrder(['table_a', 'table_b'], [
            { childTable: 'table_a', parentTable: 'table_b' },
            { childTable: 'table_b', parentTable: 'table_a' },
        ])).toThrowError('dependencia cíclica');
    });
    it('valida el perfil editable sin aceptar formatos de usuario no permitidos', () => {
        expect(UpdateManagedUserRequestSchema.safeParse({
            fullName: 'Nombre Apellido',
            username: 'nombre.apellido',
        }).success).toBe(true);
        expect(UpdateManagedUserRequestSchema.safeParse({
            fullName: 'Nombre Apellido',
            username: 'invalid username',
        }).success).toBe(false);
        expect(UpdateManagedUserRequestSchema.safeParse({
            fullName: ' ',
            username: 'valid.user',
        }).success).toBe(false);
    });
});
