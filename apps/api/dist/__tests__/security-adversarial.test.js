import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../server.js';
import { adminPool, tenantPool, withAuthenticatedTransaction } from '../db/pool.js';
import { hashPassword } from '../services/password.js';
const app = buildServer();
const password = 'AuditAislamiento_2026!';
function validCuit(prefix, seed) {
    const middle = String(seed).padStart(8, '0').slice(-8);
    const base = `${prefix}${middle}`;
    const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const weighted = [...base].reduce((sum, digit, index) => sum + Number(digit) * weights[index], 0);
    let check = 11 - (weighted % 11);
    if (check === 11)
        check = 0;
    if (check === 10)
        check = 9;
    return `${base}${check}`;
}
describe('Auditoría adversarial multi-tenant local', () => {
    let tokenA = '';
    let tokenB = '';
    let tokenViewer = '';
    let companyAId = '';
    let companyBId = '';
    let viewerUserId = '';
    let viewerTenantId = '';
    let viewerMembershipId = '';
    let cuitA = '';
    let cuitB = '';
    beforeAll(async () => {
        await app.ready();
        const identity = await tenantPool.query(`
      SELECT current_database() AS database_name,
             inet_server_addr()::text AS server_address
    `);
        const db = identity.rows[0];
        if (db.database_name !== 'ar_payroll_security_audit_20261204'
            || !db.server_address.startsWith('127.0.0.1')) {
            throw new Error('Prueba adversarial bloqueada: no apunta a la base local aislada de auditoría');
        }
        await adminPool.query(`
      INSERT INTO public.roles (code, name, description)
      VALUES
        ('OWNER', 'Titular', 'Fixture aislado de auditoría'),
        ('ADMIN', 'Administrador', 'Fixture aislado de auditoría'),
        ('LIQUIDATOR', 'Liquidador', 'Fixture aislado de auditoría'),
        ('VIEWER', 'Consulta', 'Fixture aislado de auditoría')
      ON CONFLICT (code) DO NOTHING
    `);
        const role = await adminPool.query("SELECT id FROM public.roles WHERE code = 'OWNER'");
        const viewerRole = await adminPool.query("SELECT id FROM public.roles WHERE code = 'VIEWER'");
        if (role.rowCount !== 1)
            throw new Error('Rol OWNER no disponible en fixture aislado');
        if (viewerRole.rowCount !== 1)
            throw new Error('Rol VIEWER no disponible en fixture aislado');
        const runSeed = Number(String(Date.now()).slice(-8));
        cuitA = validCuit('20', runSeed);
        cuitB = validCuit('27', runSeed + 1);
        const fixture = await adminPool.connect();
        try {
            await fixture.query('BEGIN');
            for (const item of [
                { suffix: 'A', name: 'Auditor A', legal: 'Tenant Ficticio A', cuit: cuitA },
                { suffix: 'B', name: 'Auditor B', legal: 'Tenant Ficticio B', cuit: cuitB },
            ]) {
                const user = await fixture.query(`INSERT INTO public.users (email, username, full_name, password_hash, status)
           VALUES ($1, $2, $3, $4, 'ACTIVE')
           ON CONFLICT (email) DO UPDATE
             SET full_name = EXCLUDED.full_name,
                 password_hash = EXCLUDED.password_hash,
                 status = EXCLUDED.status
           RETURNING id`, [
                    `auditor${item.suffix.toLowerCase()}@audit.local`,
                    `auditor${item.suffix.toLowerCase()}`,
                    item.name,
                    hashPassword(password),
                ]);
                const tenant = await fixture.query(`INSERT INTO public.tenants (name, slug, status)
           VALUES ($1, $2, 'ACTIVE')
           RETURNING id`, [item.legal, `audit-${item.suffix.toLowerCase()}-${Date.now()}`]);
                await fixture.query(`INSERT INTO public.tenant_memberships
             (tenant_id, user_id, role_id, status, is_default)
           VALUES ($1, $2, $3, 'ACTIVE', true)`, [tenant.rows[0].id, user.rows[0].id, role.rows[0].id]);
            }
            await fixture.query('COMMIT');
            await fixture.query('BEGIN');
            const viewerUser = await fixture.query(`INSERT INTO public.users (email, username, full_name, password_hash, status)
         VALUES ($1, $2, $3, $4, 'ACTIVE')
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
         RETURNING id`, [
                'auditorviewer@audit.local',
                'auditorviewer',
                'Auditor Vista',
                hashPassword(password),
            ]);
            const viewerTenant = await fixture.query(`INSERT INTO public.tenants (name, slug, status)
         VALUES ($1, $2, 'ACTIVE')
         ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`, ['Tenant Ficticio Vista', `audit-viewer-${Date.now()}`]);
            const viewerMembership = await fixture.query(`INSERT INTO public.tenant_memberships
           (tenant_id, user_id, role_id, status, is_default)
         VALUES ($1, $2, $3, 'ACTIVE', true)
         RETURNING id`, [viewerTenant.rows[0].id, viewerUser.rows[0].id, viewerRole.rows[0].id]);
            viewerUserId = viewerUser.rows[0].id;
            viewerTenantId = viewerTenant.rows[0].id;
            viewerMembershipId = viewerMembership.rows[0].id;
            await fixture.query('COMMIT');
        }
        catch (error) {
            await fixture.query('ROLLBACK').catch(() => undefined);
            throw error;
        }
        finally {
            fixture.release();
        }
        const loginA = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { email: 'auditora', password, deviceName: 'Audit A' },
        });
        const loginB = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { email: 'auditorb', password, deviceName: 'Audit B' },
        });
        const loginViewer = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { email: 'auditorviewer', password, deviceName: 'Audit Viewer' },
        });
        expect(loginA.statusCode).toBe(200);
        expect(loginB.statusCode).toBe(200);
        expect(loginViewer.statusCode).toBe(200);
        tokenA = loginA.json().sessionToken;
        tokenB = loginB.json().sessionToken;
        tokenViewer = loginViewer.json().sessionToken;
        const companyA = await app.inject({
            method: 'POST',
            url: '/api/v1/companies',
            headers: { authorization: `Bearer ${tokenA}` },
            payload: { cuit: cuitA, legalName: 'Empresa Ficticia A' },
        });
        const companyB = await app.inject({
            method: 'POST',
            url: '/api/v1/companies',
            headers: { authorization: `Bearer ${tokenB}` },
            payload: { cuit: cuitB, legalName: 'Empresa Ficticia B' },
        });
        expect(companyA.statusCode).toBe(201);
        expect(companyB.statusCode).toBe(201);
        companyAId = companyA.json().company.id;
        companyBId = companyB.json().company.id;
    });
    afterAll(async () => {
        await app.close();
    });
    it('reserva todas las operaciones globales de usuarios a la identidad permitida y bloquea la elevación', async () => {
        const requests = [tokenA, tokenB, tokenViewer].flatMap((token) => {
            const headers = { authorization: `Bearer ${token}` };
            return [
                app.inject({ method: 'GET', url: '/api/v1/users', headers }),
                app.inject({
                    method: 'POST',
                    url: '/api/v1/users',
                    headers,
                    payload: {
                        firstName: 'No',
                        lastName: 'Autorizado',
                        username: `blocked${Date.now()}`,
                        password: 'BlockedUser2026!',
                    },
                }),
                app.inject({
                    method: 'DELETE',
                    url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    headers,
                }),
                app.inject({
                    method: 'PUT',
                    url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    headers,
                    payload: { fullName: 'No autorizado', username: 'privilege.escalation', role: 'OWNER' },
                }),
                app.inject({
                    method: 'PATCH',
                    url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/status',
                    headers,
                    payload: { status: 'SUSPENDED' },
                }),
                app.inject({
                    method: 'POST',
                    url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/reset-password',
                    headers,
                }),
                app.inject({
                    method: 'GET',
                    url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/export.xlsx',
                    headers,
                }),
            ];
        });
        const responses = await Promise.all(requests);
        expect(responses.map((response) => response.statusCode)).toEqual(Array.from({ length: 21 }, () => 403));
        const viewerMembership = await adminPool.query('SELECT role_id FROM public.tenant_memberships WHERE id = $1', [viewerMembershipId]);
        const ownerRole = await adminPool.query("SELECT id FROM public.roles WHERE code = 'OWNER'");
        const elevationRows = await withAuthenticatedTransaction(tokenViewer, true, async (client) => {
            const result = await client.query(`UPDATE public.tenant_memberships
                SET role_id = $1
              WHERE id = $2
              RETURNING role_id`, [ownerRole.rows[0].id, viewerMembershipId]);
            return result.rowCount;
        });
        expect(elevationRows).toBe(0);
        const viewerMembershipAfter = await adminPool.query('SELECT role_id FROM public.tenant_memberships WHERE id = $1', [viewerMembershipId]);
        expect(viewerMembershipAfter.rows[0].role_id).not.toBe(ownerRole.rows[0].id);
        await expect(withAuthenticatedTransaction(tokenViewer, true, async (client) => client.query('SELECT * FROM auth_internal.list_managed_users()'))).rejects.toMatchObject({ code: '42501' });
        await expect(withAuthenticatedTransaction(tokenA, true, async (client) => client.query('SELECT * FROM auth_internal.list_managed_users()'))).rejects.toMatchObject({ code: '42501' });
    });
    it('impide lectura cruzada de empresas por ID', async () => {
        const listA = await app.inject({
            method: 'GET',
            url: '/api/v1/companies',
            headers: { authorization: `Bearer ${tokenA}` },
        });
        const listB = await app.inject({
            method: 'GET',
            url: '/api/v1/companies',
            headers: { authorization: `Bearer ${tokenB}` },
        });
        expect(listA.statusCode).toBe(200);
        expect(listB.statusCode).toBe(200);
        expect(listA.json().companies.map((item) => item.id)).not.toContain(companyBId);
        expect(listB.json().companies.map((item) => item.id)).not.toContain(companyAId);
        const crossA = await app.inject({
            method: 'GET',
            url: `/api/v1/companies/${companyBId}`,
            headers: { authorization: `Bearer ${tokenA}` },
        });
        const crossB = await app.inject({
            method: 'GET',
            url: `/api/v1/companies/${companyAId}`,
            headers: { authorization: `Bearer ${tokenB}` },
        });
        expect(crossA.statusCode).toBe(404);
        expect(crossB.statusCode).toBe(404);
    });
    it('impide modificación y eliminación cruzadas de empresas', async () => {
        const update = await app.inject({
            method: 'PATCH',
            url: `/api/v1/companies/${companyBId}`,
            headers: { authorization: `Bearer ${tokenA}` },
            payload: { legalName: 'Manipulación ajena' },
        });
        const remove = await app.inject({
            method: 'DELETE',
            url: `/api/v1/companies/${companyBId}`,
            headers: { authorization: `Bearer ${tokenA}` },
        });
        expect(update.statusCode).toBe(404);
        expect(remove.statusCode).toBe(404);
    });
    it('rechaza tokens revocados y sesión cruzada sin datos residuales', async () => {
        const logoutA = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/logout',
            headers: { authorization: `Bearer ${tokenA}` },
        });
        expect(logoutA.statusCode).toBe(200);
        const meA = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: { authorization: `Bearer ${tokenA}` },
        });
        const meB = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: { authorization: `Bearer ${tokenB}` },
        });
        expect(meA.statusCode).toBe(401);
        expect(meB.statusCode).toBe(200);
    });
    it('rechaza manipulación manual de contextos HMAC', async () => {
        const client = await tenantPool.connect();
        try {
            await client.query('BEGIN');
            await client.query("SET LOCAL app.ctx_tenant_id = '00000000-0000-4000-8000-000000000001'");
            await client.query("SET LOCAL app.ctx_user_id = '00000000-0000-4000-8000-000000000002'");
            await client.query("SET LOCAL app.ctx_role = 'OWNER'");
            await client.query("SET LOCAL app.ctx_sig = 'firma-falsa'");
            const result = await client.query('SELECT * FROM public.companies');
            expect(result.rowCount).toBe(0);
        }
        finally {
            await client.query('ROLLBACK').catch(() => undefined);
            client.release();
        }
    });
    it('rechaza escritura de una cuenta con rol VIEWER', async () => {
        const create = await app.inject({
            method: 'POST',
            url: '/api/v1/companies',
            headers: { authorization: `Bearer ${tokenViewer}` },
            payload: { cuit: '20333333334', legalName: 'Empresa Viewers No Permitida' },
        });
        expect(create.statusCode).toBe(403);
    });
    it('rechaza CORS desde un origen no autorizado', async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/health',
            headers: { origin: 'https://origen-malicioso.example' },
        });
        expect(response.statusCode).toBe(200);
        expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });
    it('health publico devuelve solo disponibilidad y no datos tecnicos', async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/health',
        });
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ status: 'ok' });
    });
});
