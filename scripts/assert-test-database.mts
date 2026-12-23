import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const TEST_DATABASE = 'ar_payroll_security_audit_20261204';

function assertDatabaseUrl(name: string, value: string | undefined, database: string): void {
  if (!value) {
    throw new Error(`${name} debe apuntar a la base de pruebas local.`);
  }

  const url = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || (url.port && url.port !== '5432')
    || url.pathname.slice(1) !== database
  ) {
    throw new Error(
      `${name} debe apuntar a 127.0.0.1:5432/${database}; se cancela para proteger otras bases.`,
    );
  }
}

assertDatabaseUrl('DATABASE_URL', process.env.DATABASE_URL, TEST_DATABASE);
assertDatabaseUrl('DATABASE_ADMIN_URL', process.env.DATABASE_ADMIN_URL, TEST_DATABASE);
if (process.env.DATABASE_RESTORE_TEST_URL) {
  assertDatabaseUrl(
    'DATABASE_RESTORE_TEST_URL',
    process.env.DATABASE_RESTORE_TEST_URL,
    'ar_payroll_restore_test',
  );
}
