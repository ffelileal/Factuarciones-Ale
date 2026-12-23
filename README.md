# AR Payroll

Aplicación para la gestión de personal y liquidación de sueldos en Argentina.

## Componentes

- `apps/api/`: API HTTP construida con Fastify.
- `apps/desktop/`: cliente React y Vite, con soporte de escritorio mediante Tauri.
- `packages/contracts/`: contratos y validaciones compartidos con Zod.
- `prisma/`: esquema de base de datos y migraciones.
- `api/`: adaptador de la API para Vercel.
- `scripts/`: desarrollo, compilación, migraciones y tareas de base de datos.
- `docs/`: documentación y reportes del proyecto.

## Requisitos

- Node.js 22 y npm.
- PostgreSQL configurado para el proyecto.
- Rust y WebView2 si se desea compilar la aplicación de escritorio con Tauri.

## Desarrollo

Instalá las dependencias y configurá las variables de entorno requeridas para la base de datos y la aplicación:

```powershell
npm ci
npm run db:migrate
npm run dev
```

Comandos útiles:

```powershell
npm run dev:api
npm run dev:desktop
npm run build:web
npm run test
```

Las pruebas integrales migran y preparan datos únicamente en `ar_payroll_security_audit_20261204` sobre `127.0.0.1:5432`. Configurá `DATABASE_URL` y `DATABASE_ADMIN_URL` en `.env` para esa base local antes de correr `npm test`; el comando se detiene si detecta otro destino.

## Despliegue

La aplicación web está configurada para compilarse y desplegarse en Vercel mediante `npm run build:web`.

## Seguridad

No agregues archivos `.env`, credenciales ni respaldos de bases de datos al repositorio. Guardá los respaldos fuera de GitHub y protegé las variables de entorno en la configuración del entorno de despliegue.
