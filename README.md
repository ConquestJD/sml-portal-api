# Portal SML — Backend API

REST API para portal escolar single-tenant. Construido con NestJS, PostgreSQL (Prisma), Redis y Cloudflare R2.

## Stack

| Tecnología | Uso |
|---|---|
| NestJS 11 + TypeScript | Framework principal |
| PostgreSQL + Prisma ORM | Base de datos |
| Redis (ioredis) | Refresh tokens, caché dashboards |
| Cloudflare R2 (S3-compatible) | Almacenamiento de archivos |
| JWT (access + refresh) | Autenticación |
| Argon2 | Hashing de contraseñas |
| Swagger / OpenAPI | Documentación auto-generada |
| class-validator | Validación de DTOs |
| Helmet + Throttler | Seguridad HTTP |

## Estructura del proyecto

```
src/
  modules/
    auth/              # Login, logout, refresh, change-password, forgot-password
    users/             # CRUD usuarios (ADMIN)
    roles/             # Roles y permisos
    files/             # Upload/download R2
    students/          # Gestión estudiantes
    parents/           # Gestión padres
    teachers/          # Gestión profesores
    courses/           # Cursos
    sections/          # Secciones y grados
    academic-years/    # Años académicos y períodos
    enrollments/       # Matrículas
    teacher-assignments/ # Asignaciones docentes
    announcements/     # Comunicados
    messaging/         # Mensajería teacher-parent
    teacher-portal/    # Portal del profesor
    student-portal/    # Portal del estudiante
    parent-portal/     # Portal del padre
    dashboards/        # Dashboards por rol
    reports/           # Reportes (skeleton)
  common/
    guards/            # JwtAuthGuard, RolesGuard
    decorators/        # @Roles, @CurrentUser, @Public
    filters/           # GlobalExceptionFilter
    interceptors/      # ResponseInterceptor
    dtos/              # PaginationDto
    utils/             # password.util
    constants/         # roles.constant
  prisma/              # PrismaService, PrismaModule
```

## Variables de entorno

Copia `.env.example` a `.env` y configura:

```env
PORT=3000
APP_URL=http://localhost:3000
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/portal_sml"
JWT_ACCESS_SECRET=...
JWT_REFRESH_SECRET=...
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
REDIS_URL=redis://localhost:6379
R2_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET=portal-sml
R2_PUBLIC_URL=https://pub-<hash>.r2.dev
```

## Comandos

```bash
# Desarrollo
npm run start:dev

# Generar Prisma Client
npm run prisma:generate

# Migraciones (development)
npm run prisma:migrate

# Migraciones (production)
npm run prisma:migrate:prod

# Seed (datos iniciales + usuarios de prueba)
npm run prisma:seed

# Build
npm run build

# Producción
npm run start:prod

# Tests
npm run test
npm run test:cov
```

## Usuarios de prueba (seed)

| Rol | Email | Contraseña |
|---|---|---|
| ADMIN | admin@colegio.edu.pe | Admin123! |
| TEACHER | profesor@colegio.edu.pe | Teacher123! |
| STUDENT | estudiante@colegio.edu.pe | Student123! |
| PARENT | padre@colegio.edu.pe | Parent123! |

## Documentación Swagger

Una vez iniciado el servidor: `http://localhost:3000/api/docs`

## Autenticación

1. `POST /api/v1/auth/login` → retorna `accessToken` + `refreshToken`
2. Incluir en header: `Authorization: Bearer <accessToken>`
3. Al vencer el access token: `POST /api/v1/auth/refresh-token` con el `refreshToken`

## Respuesta estándar

```json
{
  "success": true,
  "data": { ... },
  "meta": { "page": 1, "pageSize": 20, "total": 100, "totalPages": 5 }
}
```

Errores:
```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Invalid credentials"
  }
}
```

## RBAC

| Ruta | Roles permitidos |
|---|---|
| `/api/v1/users/*` | ADMIN |
| `/api/v1/students/*` | ADMIN |
| `/api/v1/teachers/*` | ADMIN |
| `/api/v1/parents/*` | ADMIN |
| `/api/v1/courses/*` | ADMIN |
| `/api/v1/sections/*` | ADMIN |
| `/api/v1/academic-years/*` | ADMIN |
| `/api/v1/enrollments/*` | ADMIN |
| `/api/v1/teacher-assignments/*` | ADMIN |
| `/api/v1/roles/*` | ADMIN |
| `/api/v1/reports/*` | ADMIN |
| `/api/v1/announcements` GET | TODOS |
| `/api/v1/announcements` POST/PUT/DELETE | ADMIN |
| `/api/v1/teacher/*` | TEACHER |
| `/api/v1/student/*` | STUDENT |
| `/api/v1/parent/*` | PARENT |
| `/api/v1/messaging/*` | TEACHER, PARENT |
| `/api/v1/dashboard/admin` | ADMIN |
| `/api/v1/dashboard/teacher` | TEACHER |
| `/api/v1/dashboard/student` | STUDENT |
| `/api/v1/dashboard/parent` | PARENT |

## Almacenamiento R2

Los archivos se suben a Cloudflare R2 (S3-compatible). En Postgres se guarda metadata: `FileObject` con `bucketKey`, `filename`, `mimeType`, `size`, `url`.

Las descargas retornan URLs firmadas (presigned) con TTL de 1 hora o hacen redirect 307.

## TODOs pendientes

- [ ] Email notifications (forgot-password, welcome, etc.)
- [ ] Export PDF/Excel en reportes y boletines (`/reports/:type`, `/student/grades/export`)
- [ ] Import masivo de estudiantes (CSV) `/students/import`
- [ ] Configuración de notificaciones por usuario (`/student/settings`)
- [ ] WebSockets para mensajería en tiempo real
- [ ] Tests unitarios e integración por módulo
- [ ] CI/CD pipeline
- [ ] Logs estructurados con Pino (`nestjs-pino`)
