import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../server.js';
import { tenantPool } from '../db/pool.js';
const app = buildServer();
afterAll(async () => {
    await app.close();
});
describe('health endpoint', () => {
    it('reports database failure without exposing internal errors', async () => {
        const query = vi
            .spyOn(tenantPool, 'query')
            .mockRejectedValue(new Error('internal database connection detail'));
        try {
            const response = await app.inject({
                method: 'GET',
                url: '/api/v1/health',
            });
            expect(response.statusCode).toBe(503);
            expect(response.json()).toEqual({ status: 'unavailable' });
            expect(response.body).not.toContain('internal database connection detail');
        }
        finally {
            query.mockRestore();
        }
    });
});
