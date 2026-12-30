# Portal SML · Backend API

🇬🇧 [English](README.md) · 🇪🇸 Español

API REST del portal escolar del colegio **Santa María Laura**. Da servicio a cuatro portales (administración, profesor, padre y estudiante) con autenticación JWT y permisos por rol.

> Frontend: [`portal-SML`](https://github.com/ConquestJD/portal-SML)

## Módulos

| Módulo | Qué hace |
|---|---|
| `auth` | Login, logout, refresh token, cambio de contraseña, foto de perfil |
| `users`, `roles` | Usuarios y permisos (solo ADMIN) |
| `students`, `parents`, `teachers` | Gestión de estudiantes, padres y profesores |
| `academic-years`, `sections`, `courses` | Años académicos, grados/secciones y cursos |
| `enrollments`, `teacher-assignments` | Matrículas y asignación docente |
| `campus-attendance` | Ingreso diario y asistencia al colegio |
| `announcements`, `messaging` | Comunicados y mensajería profesor–padre |
| `teacher-portal`, `parent-portal`, `student-portal` | Endpoints de cada portal |
| `dashboards`, `reports` | Indicadores por rol y reportes de asistencia |
| `files` | Subida y descarga de archivos en Cloudflare R2 |
| `settings` | Configuración del colegio |

## Stack

| Capa | Tecnología |
|---|---|
| Framework | NestJS 11 + TypeScript |
| Base de datos | PostgreSQL + Prisma ORM 7 |
| Caché / sesiones | Redis (ioredis) para refresh tokens y dashboards (opcional) |
| Archivos | Cloudflare R2 (compatible con S3) |
| Seguridad | JWT access + refresh, Argon2, Helmet, Throttler |
| Logs | Pino (`nestjs-pino`) |
| Documentación | Swagger / OpenAPI |
| Despliegue | Docker / Nixpacks en Railway |

## Configuración

Copia `.env.example` a `.env` y completa:

| Variable | Uso |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_*_EXPIRES_IN` | Firma y duración de los tokens |
| `REDIS_URL` | Redis (si falta, el login sigue funcionando) |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Almacenamiento de archivos. El bucket de documentos debe ser privado: la API entrega enlaces que caducan |
| `R2_PUBLIC_BUCKET`, `R2_PUBLIC_URL` | Bucket público aparte, solo para fotos de perfil |
| `PORT`, `APP_URL`, `NODE_ENV` | Servidor |
| `BOOTSTRAP_ADMIN_EMAIL`, `_PASSWORD`, `_FIRST_NAME`, `_LAST_NAME` | Primer administrador. Solo se usan al arrancar con la base sin usuarios; después se pueden quitar |

## Desarrollo local

```bash
npm install
npm run prisma:migrate     # crea las tablas
npm run prisma:seed        # datos iniciales (año 2026, secciones, admin)
npm run start:dev          # http://localhost:3000
```

Swagger queda disponible en `/api/docs`, salvo en producción.

Los cambios de `prisma/schema.prisma` se guardan como migraciones en `prisma/migrations` con `npm run prisma:migrate`. Si tu base local se creó con `prisma db push`, ejecuta antes `npm run prisma:migrate:prod` una vez: registra las migraciones que ya cubre y conserva los datos.

## Despliegue

Railway compila la imagen (Prisma Client se genera antes de compilar Nest). La app falla al iniciar si falta `DATABASE_URL`, para no conectarse por error a localhost.

Al arrancar aplica las migraciones pendientes. Si una falla, la nueva versión no arranca.

---

Desarrollado por [Juan Diego Huamán](https://www.linkedin.com/in/juandiegohuaman/) · [NeoWeb](https://neoweb.website)
