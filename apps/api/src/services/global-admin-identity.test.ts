import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivatedSessionContext } from '../db/pool.js';
import { assertGlobalAdmin, isGlobalAdminEmail } from './global-admin-identity.js';

const sessionContext = (userEmail: string, roleCode: string | null): ActivatedSessionContext => ({
  sessionId: 'session-id',
  userId: 'user-id',
  userEmail,
  userFullName: 'Test User',
  activeTenantId: null,
  tenantName: null,
  tenantSlug: null,
  membershipId: null,
  roleCode,
});

describe('identidad de administrador global', () => {
  beforeEach(() => {
    vi.stubEnv('MASTER_EMAIL', 'admin@example.test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('compara la identidad normalizando espacios y mayúsculas, sin depender del rol del tenant', () => {
    const context = sessionContext(' ADMIN@example.test ', 'VIEWER');

    expect(isGlobalAdminEmail(context.userEmail)).toBe(true);
    expect(() => assertGlobalAdmin(context)).not.toThrow();
  });

  it('deniega a otros usuarios aunque tengan rol OWNER', () => {
    const context = sessionContext('owner@example.test', 'OWNER');

    expect(isGlobalAdminEmail(context.userEmail)).toBe(false);
    expect(() => assertGlobalAdmin(context)).toThrowError('Acceso denegado.');
  });
});
