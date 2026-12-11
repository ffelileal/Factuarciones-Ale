import { seedDatabase } from '../prisma/seed.mts';

const databaseUrl = process.env.DATABASE_ADMIN_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_ADMIN_URL debe apuntar a la base de pruebas local.');
}

const database = new URL(databaseUrl);
if (
  database.hostname !== '127.0.0.1'
  || database.pathname.slice(1) !== 'ar_payroll_security_audit_20261204'
) {
  throw new Error('Seed bloqueado: solo se permite ar_payroll_security_audit_20261204 en 127.0.0.1.');
}

await seedDatabase();
