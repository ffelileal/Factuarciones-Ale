import type { PoolClient } from 'pg';
import type { CreateManagedUserRequestDto } from '@ar-payroll/contracts';
import type { ActivatedSessionContext } from '../db/pool.js';
import { describe, expect, it, vi } from 'vitest';
import { UserService } from './user.service.js';
import { verifyPassword } from './password.js';

const ownerContext: ActivatedSessionContext = {
  sessionId: 'session-id',
  userId: 'owner-id',
  userEmail: 'owner@example.test',
  userFullName: 'Owner',
  activeTenantId: 'tenant-a',
  tenantName: 'Workspace A',
  tenantSlug: 'workspace-a',
  membershipId: 'membership-id',
  roleCode: 'OWNER',
};

describe('administración de usuarios', () => {
  it('crea usuarios solo para OWNER y almacena una contraseña cifrada', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        user_id: 'new-user-id',
        username: 'ana',
        full_name: 'Ana Ejemplo',
        tenant_id: 'tenant-a',
      }],
    });
    const service = new UserService();
    const input: CreateManagedUserRequestDto = {
      firstName: 'Ana',
      lastName: 'Ejemplo',
      username: 'ana',
      password: 'temporary-password',
    };

    const user = await service.createManagedUser(
      { query } as unknown as PoolClient,
      ownerContext,
      input,
    );

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('auth_internal.create_managed_user');
    expect(params.slice(0, 3)).toEqual(['Ana', 'Ejemplo', 'ana']);
    expect(params[3]).not.toBe(input.password);
    expect(verifyPassword(input.password, String(params[3]))).toBe(true);
    expect(user).toEqual({
      id: 'new-user-id',
      username: 'ana',
      full_name: 'Ana Ejemplo',
      tenant_id: 'tenant-a',
    });
  });

  it('rechaza la creación de usuarios para roles distintos de OWNER', async () => {
    const query = vi.fn();
    const service = new UserService();

    await expect(service.createManagedUser(
      { query } as unknown as PoolClient,
      { ...ownerContext, roleCode: 'ADMIN' },
      {
        firstName: 'Ana',
        lastName: 'Ejemplo',
        username: 'ana',
        password: 'temporary-password',
      },
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(query).not.toHaveBeenCalled();
  });

  it('informa si el nombre de usuario ya existe', async () => {
    const query = vi.fn().mockRejectedValue(new Error('USERNAME_ALREADY_EXISTS'));
    const service = new UserService();

    await expect(service.createManagedUser(
      { query } as unknown as PoolClient,
      ownerContext,
      {
        firstName: 'Ana',
        lastName: 'Ejemplo',
        username: 'ana',
        password: 'temporary-password',
      },
    )).rejects.toMatchObject({ statusCode: 409 });
  });

  it('aprueba una solicitud pendiente del espacio del OWNER', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ approved_user_id: 'pending-user-id', membership_status: 'ACTIVE' }],
    });
    const service = new UserService();

    await expect(service.approvePendingUser(
      { query } as unknown as PoolClient,
      ownerContext,
      'pending-user-id',
    )).resolves.toEqual({
      approved_user_id: 'pending-user-id',
      membership_status: 'ACTIVE',
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM auth_internal.approve_pending_registration($1::UUID)',
      ['pending-user-id'],
    );
  });

  it('no permite aprobar solicitudes a roles distintos de OWNER', async () => {
    const query = vi.fn();
    const service = new UserService();

    await expect(service.approvePendingUser(
      { query } as unknown as PoolClient,
      { ...ownerContext, roleCode: 'ADMIN' },
      'pending-user-id',
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(query).not.toHaveBeenCalled();
  });

  it('lista usuarios existentes para OWNER', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        user_id: 'user-id',
        username: 'ana',
        full_name: 'Ana Ejemplo',
        email: 'ana@local.ar',
        status: 'ACTIVE',
        created_at: '2026-01-01T00:00:00.000Z',
      }],
    });
    const service = new UserService();

    const users = await service.listManagedUsers(
      { query } as unknown as PoolClient,
      ownerContext,
    );

    expect(query).toHaveBeenCalledWith('SELECT * FROM auth_internal.list_managed_users()');
    expect(users).toEqual([{
      id: 'user-id',
      username: 'ana',
      full_name: 'Ana Ejemplo',
      email: 'ana@local.ar',
      status: 'ACTIVE',
      created_at: '2026-01-01T00:00:00.000Z',
    }]);
  });

  it('no permite administrar usuarios a roles distintos de OWNER', async () => {
    const query = vi.fn();
    const service = new UserService();

    await expect(service.listManagedUsers(
      { query } as unknown as PoolClient,
      { ...ownerContext, roleCode: 'ADMIN' },
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(query).not.toHaveBeenCalled();
  });
});
