import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../server.js';
import { authService } from '../services/auth.service.js';
const app = buildServer();
afterAll(async () => {
    await app.close();
});
describe('autorización de administración de usuarios', () => {
    it('permite el registro propio y delega su procesamiento en el servicio de autenticación', async () => {
        const registration = vi
            .spyOn(authService, 'registerUser')
            .mockResolvedValue({ status: 'ACTIVE' });
        try {
            const response = await app.inject({
                method: 'POST',
                url: '/api/v1/auth/register',
                payload: {
                    firstName: 'Cuenta',
                    lastName: 'Nueva',
                    username: 'signup-new',
                    password: 'NewUser2026!',
                    confirmPassword: 'NewUser2026!',
                },
            });
            expect(response.statusCode).toBe(201);
            expect(response.json().status).toBe('ACTIVE');
            expect(registration).toHaveBeenCalledWith({
                firstName: 'Cuenta',
                lastName: 'Nueva',
                username: 'signup-new',
                password: 'NewUser2026!',
                confirmPassword: 'NewUser2026!',
            });
        }
        finally {
            registration.mockRestore();
        }
    });
    it('requiere autenticación antes de listar, crear, editar o eliminar usuarios', async () => {
        const list = await app.inject({ method: 'GET', url: '/api/v1/users' });
        const create = await app.inject({
            method: 'POST',
            url: '/api/v1/users',
            payload: {
                firstName: 'Cuenta',
                lastName: 'No autorizada',
                username: 'signup-blocked',
                password: 'BlockedUser2026!',
            },
        });
        const update = await app.inject({
            method: 'PUT',
            url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            payload: { fullName: 'No autorizado', username: 'signup-blocked' },
        });
        const remove = await app.inject({
            method: 'DELETE',
            url: '/api/v1/users/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        });
        expect(list.statusCode).toBe(401);
        expect(create.statusCode).toBe(401);
        expect(update.statusCode).toBe(401);
        expect(remove.statusCode).toBe(401);
    });
});
