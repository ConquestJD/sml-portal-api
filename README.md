# SML Portal · Backend API

🇬🇧 English · 🇪🇸 [Español](README.es.md)

REST API for the **Santa María Laura** school portal. It serves four portals (administration, teacher, parent and student) with JWT authentication and role-based permissions.

> Frontend: [`portal-SML`](https://github.com/ConquestJD/portal-SML)

## Modules

| Module | What it does |
|---|---|
| `auth` | Login, logout, refresh token, password change, profile photo |
| `users`, `roles` | Users and permissions (ADMIN only) |
| `students`, `parents`, `teachers` | Student, parent and teacher management |
| `academic-years`, `sections`, `courses` | Academic years, grades/sections and courses |
| `enrollments`, `teacher-assignments` | Enrollments and teacher assignments |
| `campus-attendance` | Daily check-in and school attendance |
| `announcements`, `messaging` | Announcements and teacher–parent messaging |
| `teacher-portal`, `parent-portal`, `student-portal` | Endpoints for each portal |
| `dashboards`, `reports` | Per-role indicators and attendance reports |
| `files` | File upload and download on Cloudflare R2 |
| `settings` | School settings |

## Tech stack

| Layer | Technology |
|---|---|
| Framework | NestJS 11 + TypeScript |
| Database | PostgreSQL + Prisma ORM 7 |
| Cache / sessions | Redis (ioredis) for refresh tokens and dashboards (optional) |
| Files | Cloudflare R2 (S3-compatible) |
| Security | JWT access + refresh tokens, Argon2, Helmet, Throttler |
| Logging | Pino (`nestjs-pino`) |
| Docs | Swagger / OpenAPI |
| Deployment | Docker / Nixpacks on Railway |

## Configuration

Copy `.env.example` to `.env` and fill in:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_*_EXPIRES_IN` | Token signing and lifetime |
| `REDIS_URL` | Redis (login still works without it) |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | File storage. The documents bucket must be private: the API hands out expiring links |
| `R2_PUBLIC_BUCKET`, `R2_PUBLIC_URL` | Separate public bucket, for profile photos only |
| `PORT`, `APP_URL`, `NODE_ENV` | Server |
| `BOOTSTRAP_ADMIN_EMAIL`, `_PASSWORD`, `_FIRST_NAME`, `_LAST_NAME` | First administrator. Only used at startup when the database has no users; remove them afterwards |

## Local development

```bash
npm install
npm run prisma:migrate     # creates the tables
npm run prisma:seed        # initial data (2026 school year, sections, admin)
npm run start:dev          # http://localhost:3000
```

Swagger is available at `/api/docs`, except in production.

Changes to `prisma/schema.prisma` are stored as migrations in `prisma/migrations` with `npm run prisma:migrate`. If your local database was created with `prisma db push`, run `npm run prisma:migrate:prod` once first: it records the migrations it already covers and keeps the data.

## Deployment

Railway builds the image (Prisma Client is generated before the Nest build). The app fails at startup if `DATABASE_URL` is missing, so it never connects to localhost by mistake.

Pending migrations are applied on startup. If one fails, the new version does not start.

---

Built by [Juan Diego Huamán](https://www.linkedin.com/in/juandiegohuaman/) · [NeoWeb](https://neoweb.website)
