# AR-PAYROLL - Contexto para Antigravity

## Resumen

Aplicación de gestión laboral y liquidación de sueldos para Argentina. La
arquitectura activa es un monorepo web con:

- API Fastify + PostgreSQL.
- PostgreSQL con FORCE RLS y sesiones propias.
- Cliente React/Vite accesible desde el navegador.
- Contratos compartidos con Zod.

El despliegue web se realiza mediante Vercel. El flujo activo se encuentra en
`apps/api`, `apps/desktop`, `packages/contracts` y `prisma/migrations`.

## Cambios realizados

### Autenticación y usuarios

- Se creó un usuario maestro con rol `OWNER`.
- El OWNER puede crear usuarios de forma directa, listar las cuentas y revocar accesos desde **Usuarios**.
- El registro público crea una cuenta privada; no se seleccionan espacios ni se requiere aprobación. Las invitaciones están deshabilitadas.
- Las cuentas nuevas comienzan sin empresas ni datos de otros usuarios.
- El login acepta correo electrónico o nombre de usuario.
- Las contraseñas se almacenan con scrypt; nunca deben guardarse en el código,
  documentación o respuestas.
- La interfaz muestra `Hola Cr. Nombre Apellido` luego del login.

### Aislamiento de información

- Las consultas usan sesiones firmadas y contexto RLS local.
- La conexión de ejecución usa el rol `app_tenant_user`, sin `BYPASSRLS`.
- Cada usuario solo puede consultar y modificar las empresas que posee, incluso cuando tiene rol OWNER; RLS aplica el aislamiento a sus registros relacionados.
- Las empresas nuevas quedan asignadas al usuario que las crea. Los respaldos y documentos de clientes no son compartidos con otros usuarios.
- Los tenants y las membresías se conservan únicamente como detalles internos de autenticación y RLS; la interfaz no permite seleccionar ni cambiar espacios.
- `DATABASE_ADMIN_URL` se usa únicamente para migraciones administrativas.
- Las conexiones y secretos se mantienen en `.env`, que no debe versionarse.

### Empresas

- La opción **Eliminar** permite borrar únicamente empresas vacías: el servidor verifica los datos asociados a tu cuenta y bloquea la operación si encuentra empleados, documentos, liquidaciones, recibos u otros registros.
- Las empresas con información deben conservarse mediante **Archivar**; los eventos de auditoría append-only se mantienen incluso cuando se elimina una empresa vacía.

### Vacaciones

Se agregó el módulo de vacaciones en:

- `apps/api/src/services/employee.service.ts`
- `apps/desktop/src/components/VacationWorkspace.tsx`
- `apps/desktop/src/lib/apiClient.ts`

Reglas implementadas:

- 14, 21, 28 o 35 días corridos según antigüedad.
- Temporada ordinaria del 1 de octubre al 30 de abril.
- Inicio en lunes o día hábil siguiente según corresponda.
- Validación de solapamientos.
- Máximo de **dos períodos de vacaciones por empleado por año**.
- Listado filtrable por empresa y año.

### Limpieza de datos

- Se eliminaron los datos operativos de clientes de la base local:
  empresas, empleados, vacaciones, liquidaciones, recibos, documentos,
  importaciones y auditoría operativa.
- Se conservaron usuarios, roles y catálogos globales.
- Las cuentas de prueba rápida fueron eliminadas de la base y de la interfaz.

### Navegación

- La primera sección después del login es **Inicio**.
- Se eliminaron las credenciales precargadas y botones de cuentas demo.
- La pantalla inicial permite iniciar sesión o crear una cuenta privada.

### Respaldos y exportación ARCA LSD

- **Copias de seguridad** genera respaldos Excel manuales de los datos propios de la cuenta. Los archivos se guardan en la base de datos con RLS y quedan disponibles para descarga autorizada e historial.
- El Excel conserva IDs y relaciones, limita usuarios a columnas no sensibles y excluye credenciales. Para documentos incluye metadatos: los binarios originales no están almacenados por el sistema.
- El respaldo PostgreSQL completo sigue siendo una operación interna; no se expone a contadores. No hay programación automática ni restauración desde la aplicación.
- **ARCA LSD** permite seleccionar varias liquidaciones y descargar un ZIP con un TXT independiente por liquidación, sin combinar CUIT de empleadores.
- La migración `0011_tenant_backup_artifacts` agrega almacenamiento privado e historial de artefactos; debe aplicarse por el procedimiento normal antes de habilitar el módulo en un entorno.

## Migraciones

Las migraciones se aplican en orden con:

```powershell
npm run db:migrate
```

Migraciones relevantes:

- `0001_initial_schema`: esquema inicial de 41 tablas.
- `0002_rls_and_immutability_triggers`: RLS, sesiones y triggers.
- `0003_vacations_reporting`: índice de vacaciones.
- `0004_supabase_pgcrypto_schema`: compatibilidad HMAC histórica.
- `0005_managed_users`: usuarios administrables y usernames.
- `0006_clear_client_data`: limpieza de datos operativos de clientes.
- `0007_registration_and_workspace_names`: registro histórico por espacio,
  reparación de membresías y nombres de los espacios.
- `0012_invitation_based_registration` (nombre histórico): conserva la
  administración de accesos existentes y revoca el registro público y el alta manual.
- `0013_disable_user_creation`: elimina funciones de invitación previas y
  bloquea el registro público sin borrar cuentas ni invitaciones existentes.
- `0014_user_data_isolation`: agrega propiedad por empresa, aplica RLS por usuario y
  vuelve a habilitar únicamente el alta de usuarios desde OWNER.
- `0015_pending_public_registration`: habilita solicitudes públicas de acceso con
  aprobación explícita del OWNER y registro de auditoría.
- `0016_private_user_accounts`: elimina los datos operativos existentes de clientes,
  aplica RLS por propietario sin excepciones para OWNER y crea cuentas públicas
  con datos privados propios.

## Comandos principales

```powershell
npm run dev
npm run dev:api
npm run dev:desktop
npm run db:migrate
npm run build:contracts
npm run build:api
npm run build:desktop
npm run test
```

Para provisionar una base nueva, configure `APP_TENANT_PASSWORD` en el entorno de
migración como secreto separado. No agregue contraseñas en archivos SQL ni en el
repositorio. La aplicación nunca usa un rol con `BYPASSRLS`.

## Validaciones realizadas

- Build de contratos: correcto.
- Build de API: correcto.
- Build web: correcto.
- Pruebas focalizadas de administración de usuarios: 7 aprobadas.
- Login del OWNER contra la base local: `200`.
- Listado de usuarios autenticado: `200`.
- No se aplicaron migraciones en esta validación; las solicitudes públicas requieren aplicar `0015_pending_public_registration`.
- Verificación de rol de aplicación: `bypass_rls=false`.
- Datos operativos principales en la base local: cero registros después de la
  limpieza.

## Archivos principales

- `apps/api/src/server.ts`: rutas Fastify.
- `apps/api/src/services/auth.service.ts`: autenticación y sesiones.
- `apps/api/src/services/user.service.ts`: gestión de usuarios provisionados por OWNER.
- `apps/api/src/services/employee.service.ts`: empleados y vacaciones.
- `apps/desktop/src/App.tsx`: navegación, login, provisión de usuarios y saludo.
- `apps/desktop/src/components/VacationWorkspace.tsx`: interfaz de vacaciones.
- `packages/contracts/src/index.ts`: esquemas compartidos.
- `scripts/create-master-user.ts`: provisionamiento del OWNER.
- `prisma/migrations/`: esquema y cambios de base de datos.

## Notas para continuar

- No volver a agregar credenciales de prueba en la interfaz.
- No conectar la API con el usuario administrador de PostgreSQL; usar el rol
  de aplicación para conservar RLS.
- Solo OWNER puede crear usuarios desde **Usuarios**.
- Para cambiar reglas de negocio de vacaciones, actualizar la validación del
  servicio y agregar una prueba focalizada.
