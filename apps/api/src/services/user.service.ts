import type pg from 'pg';
import type { CreateManagedUserRequestDto } from '@ar-payroll/contracts';
import { AuthenticationError, type ActivatedSessionContext } from '../db/pool.js';
import { hashPassword } from './password.js';

export class UserService {
  async createManagedUser(
    client: pg.PoolClient,
    ctx: ActivatedSessionContext,
    input: CreateManagedUserRequestDto,
  ) {
    this.assertOwner(ctx);
    try {
      const result = await client.query<{
        user_id: string;
        username: string;
        full_name: string;
        tenant_id: string;
      }>(
        `SELECT * FROM auth_internal.create_managed_user(
           $1::VARCHAR, $2::VARCHAR, $3::VARCHAR, $4::TEXT
         )`,
        [
          input.firstName,
          input.lastName,
          input.username,
          hashPassword(input.password),
        ],
      );
      const user = result.rows[0];
      if (!user) {
        throw new Error('La base de datos no devolvió la cuenta creada.');
      }
      return {
        id: user.user_id,
        username: user.username,
        full_name: user.full_name,
        tenant_id: user.tenant_id,
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes('USERNAME_ALREADY_EXISTS')) {
        throw new AuthenticationError('Ese nombre de usuario ya está en uso.', 409);
      }
      throw error;
    }
  }

  async listManagedUsers(client: pg.PoolClient, ctx: ActivatedSessionContext) {
    this.assertOwner(ctx);
    const result = await client.query<{
      user_id: string;
      username: string;
      full_name: string;
      email: string;
      status: string;
      created_at: string;
    }>('SELECT * FROM auth_internal.list_managed_users()');
    return result.rows.map((row) => ({
      id: row.user_id,
      username: row.username,
      full_name: row.full_name,
      email: row.email,
      status: row.status,
      created_at: row.created_at,
    }));
  }

  async approvePendingUser(
    client: pg.PoolClient,
    ctx: ActivatedSessionContext,
    userId: string,
  ) {
    this.assertOwner(ctx);
    try {
      const result = await client.query<{
        approved_user_id: string;
        membership_status: string;
      }>(
        'SELECT * FROM auth_internal.approve_pending_registration($1::UUID)',
        [userId],
      );
      const user = result.rows[0];
      if (!user) {
        throw new Error('La base de datos no confirmó la aprobación.');
      }
      return {
        approved_user_id: user.approved_user_id,
        membership_status: user.membership_status,
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes('PENDING_USER_NOT_FOUND')) {
        throw new AuthenticationError('La solicitud pendiente no existe en tu cuenta.', 404);
      }
      throw error;
    }
  }

  async removeManagedUser(
    client: pg.PoolClient,
    ctx: ActivatedSessionContext,
    userId: string,
  ) {
    this.assertOwner(ctx);
    try {
      const result = await client.query<{ removed_user_id: string; user_status: string }>(
        'SELECT * FROM auth_internal.remove_managed_user($1)',
        [userId],
      );
      return result.rows[0];
    } catch (error) {
      if (error instanceof Error && error.message.includes('CANNOT_REMOVE_SELF')) {
        throw new AuthenticationError('No podés eliminar tu propia cuenta OWNER.', 400);
      }
      if (error instanceof Error && error.message.includes('CANNOT_REMOVE_OWNER')) {
        throw new AuthenticationError('La cuenta OWNER no se puede eliminar.', 403);
      }
      throw error;
    }
  }

  private assertOwner(ctx: ActivatedSessionContext): void {
    if (ctx.roleCode !== 'OWNER') {
      throw new AuthenticationError('Solo el usuario OWNER puede administrar usuarios.', 403);
    }
  }
}

export const userService = new UserService();
