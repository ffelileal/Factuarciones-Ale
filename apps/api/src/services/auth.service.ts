import crypto from 'node:crypto';
import pg from 'pg';
import {
  tenantPool,
  withAuthenticatedTransaction,
  hashSessionToken,
  AuthenticationError,
} from '../db/pool.js';
import type { LoginResponseDto, RegisterUserRequestDto } from '@ar-payroll/contracts';
import { hashPassword, verifyPassword } from './password.js';
import { isGlobalAdminEmail } from './global-admin-identity.js';
export { hashPassword, verifyPassword };

export class AuthService {
  async registerUser(input: RegisterUserRequestDto): Promise<{ status: 'ACTIVE' }> {
    const client = await tenantPool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT * FROM auth_internal.request_user_registration(
           $1::VARCHAR, $2::VARCHAR, $3::VARCHAR, $4::TEXT
         )`,
        [
          input.firstName,
          input.lastName,
          input.username,
          hashPassword(input.password),
        ],
      );
      if (result.rowCount !== 1) {
        throw new Error('La base de datos no confirmó la solicitud de registro.');
      }
      await client.query('COMMIT');
      return { status: 'ACTIVE' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof pg.DatabaseError && error.message.includes('USERNAME_ALREADY_EXISTS')) {
        throw new AuthenticationError('Ese nombre de usuario ya está registrado.', 409);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async login(params: {
    email: string;
    password: string;
    deviceName?: string;
    ipAddress?: string;
  }): Promise<LoginResponseDto> {
    const client = await tenantPool.connect();
    try {
      await client.query('BEGIN');

      const lookup = await client.query<{
        user_id: string;
        email: string;
        full_name: string;
        password_hash: string;
        status: string;
        failed_login_attempts: number;
        locked_until: Date | null;
      }>('SELECT * FROM auth_internal.lookup_user_for_login($1)', [params.email]);

      if (lookup.rowCount === 0) {
        throw new AuthenticationError('Credenciales inválidas.');
      }

      const user = lookup.rows[0];
      if (user.status !== 'ACTIVE') {
        throw new AuthenticationError('La cuenta de usuario se encuentra suspendida o inactiva.', 403);
      }

      const validPassword = verifyPassword(params.password, user.password_hash);
      if (!validPassword) {
        await client.query('SELECT auth_internal.record_failed_login($1)', [user.user_id]);
        await client.query('COMMIT');
        throw new AuthenticationError('Credenciales inválidas.');
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashSessionToken(rawToken);

      const sessionRes = await client.query<{
        session_id: string;
        expires_at: Date;
        active_tenant_id: string | null;
        active_membership_id: string | null;
      }>('SELECT * FROM auth_internal.create_authenticated_session($1, $2, $3, $4, 12)', [
        user.user_id,
        tokenHash,
        params.ipAddress ?? '127.0.0.1',
        params.deviceName ?? 'Web Browser Client',
      ]);

      const sessionRow = sessionRes.rows[0];

      await client.query('COMMIT');

      return {
        sessionToken: rawToken,
        expiresAt: new Date(sessionRow.expires_at).toISOString(),
        user: {
          id: user.user_id,
          email: user.email,
          fullName: user.full_name,
        },
        hasActiveAccount: sessionRow.active_tenant_id !== null,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async getMe(rawToken: string) {
    return withAuthenticatedTransaction(rawToken, false, async (client, ctx) => {
      const passwordState = await client.query<{ must_change_password: boolean }>(
        'SELECT must_change_password FROM public.users WHERE id = $1',
        [ctx.userId],
      );
      const rlsVerification = await client.query<{
        current_db_user: string;
      }>(
        'SELECT current_user AS current_db_user',
      );

      return {
        user: {
          id: ctx.userId,
          email: ctx.userEmail,
          fullName: ctx.userFullName,
        },
        hasActiveAccount: ctx.activeTenantId !== null,
        roleCode: ctx.roleCode,
        isGlobalAdmin: isGlobalAdminEmail(ctx.userEmail),
        mustChangePassword: passwordState.rows[0]?.must_change_password ?? false,
        rlsContext: rlsVerification.rows[0],
      };
    }, { allowPasswordChange: true });
  }

  async changeOwnPassword(
    rawToken: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ changed: true }> {
    return withAuthenticatedTransaction(rawToken, false, async (client, ctx) => {
      const user = await client.query<{ password_hash: string }>(
        'SELECT password_hash FROM public.users WHERE id = $1',
        [ctx.userId],
      );
      if (!user.rows[0] || !verifyPassword(currentPassword, user.rows[0].password_hash)) {
        throw new AuthenticationError('La contraseña actual es incorrecta.', 403);
      }

      await client.query(
        'SELECT auth_internal.change_own_password($1::UUID, $2::TEXT)',
        [ctx.sessionId, hashPassword(newPassword)],
      );
      return { changed: true };
    }, { allowPasswordChange: true });
  }

  async logout(rawToken: string): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken);
    const client = await tenantPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT auth_internal.revoke_session($1, false, 'USER_LOGOUT')", [
        tokenHash,
      ]);
      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
    } finally {
      client.release();
    }
  }
}

export const authService = new AuthService();
