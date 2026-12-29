import {
  Controller,
  Get,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RedisService } from './redis.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { LOGIN_THROTTLING, accountKey, clientIp } from './login-throttling';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../files/r2.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import * as passwords from '../../common/utils/password.util';

// uuid se publica solo como ESM y Jest no lo carga; aquí no se suben archivos.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

@Controller('notas')
class NotasController {
  @Get()
  list() {
    return ['nota'];
  }
}

const DNI = '70000001';

describe('Seguridad de autenticación', () => {
  let app: INestApplication;
  let user: Record<string, any>;
  let redis: Map<string, string>;

  beforeEach(async () => {
    redis = new Map();
    process.env.JWT_ACCESS_SECRET = 'secreto-de-prueba';
    process.env.JWT_REFRESH_SECRET = 'otro-secreto-de-prueba';
    user = {
      id: 'u1',
      username: 's2026001',
      email: null,
      status: 'ACTIVE',
      mustChangePassword: false,
      tokenVersion: 0,
      passwordHash: await passwords.hashPassword(DNI),
      role: { name: 'STUDENT' },
    };
    const prisma = {
      user: {
        findUnique: ({ where }: any) =>
          Promise.resolve(
            where.id === user.id || where.username === user.username
              ? { ...user }
              : null,
          ),
        update: ({ data }: any) => {
          const { tokenVersion, ...rest } = data;
          Object.assign(user, rest);
          if (tokenVersion) user.tokenVersion += tokenVersion.increment;
          return Promise.resolve({ ...user });
        },
      },
    };
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        PassportModule,
        JwtModule.register({}),
        ThrottlerModule.forRoot(LOGIN_THROTTLING),
      ],
      controllers: [AuthController, NotasController],
      providers: [
        AuthService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
        {
          provide: RedisService,
          useValue: {
            get: (key: string) => Promise.resolve(redis.get(key) ?? null),
            set: (key: string, value: string) => Promise.resolve(redis.set(key, value)),
            // Como si Redis estuviera caído al revocar: la sesión debe cerrarse igual.
            del: () => Promise.resolve(),
          },
        },
        { provide: R2Service, useValue: {} },
      ],
    }).compile();
    // init() dispararía onApplicationBootstrap, que crea datos en una base real.
    module.get(AuthService).onApplicationBootstrap = () => Promise.resolve();
    app = module.createNestApplication();
    app.useGlobalGuards(new JwtAuthGuard(app.get(Reflector)));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(() => app.close());

  const login = (password: string, username = 's2026001') =>
    request(app.getHttpServer())
      .post('/auth/login')
      .send({ username, password });
  const notas = (token: string) =>
    request(app.getHttpServer())
      .get('/notas')
      .set('Authorization', `Bearer ${token}`);
  const change = (
    token: string,
    currentPassword: string,
    newPassword: string,
  ) =>
    request(app.getHttpServer())
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword, newPassword });

  it('quien entra con el DNI solo puede cambiar la contraseña', async () => {
    const res = await login(DNI).expect(200);
    expect(res.body.user.mustChangePassword).toBe(true);
    expect(res.body.user.passwordHash).toBeUndefined();

    await notas(res.body.accessToken).expect(403);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .expect(200);

    await change(res.body.accessToken, DNI, 'caballo-azul').expect(200);

    const again = await login('caballo-azul').expect(200);
    expect(again.body.user.mustChangePassword).toBe(false);
    await notas(again.body.accessToken).expect(200);
  });

  it('no acepta como nueva otra contraseña numérica, corta o igual', async () => {
    const { body } = await login(DNI).expect(200);
    await change(body.accessToken, DNI, '87654321').expect(400);
    await change(body.accessToken, DNI, 'corta1').expect(400);
    await change(body.accessToken, DNI, `${DNI}a`).expect(400);
    user.passwordHash = await passwords.hashPassword('caballo-azul');
    await change(body.accessToken, 'caballo-azul', 'caballo-azul').expect(400);
  });

  it('cambiar o restablecer la contraseña cierra las sesiones abiertas', async () => {
    user.passwordHash = await passwords.hashPassword('caballo-azul');
    const { body } = await login('caballo-azul').expect(200);
    const refresh = () =>
      request(app.getHttpServer())
        .post('/auth/refresh-token')
        .send({ refreshToken: body.refreshToken });
    await notas(body.accessToken).expect(200);

    await change(body.accessToken, 'caballo-azul', 'tortuga-verde').expect(200);
    await notas(body.accessToken).expect(401);
    await refresh().expect(401);
  });

  it('cerrar sesión anula los tokens aunque Redis esté caído', async () => {
    user.passwordHash = await passwords.hashPassword('caballo-azul');
    const { body } = await login('caballo-azul').expect(200);
    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .expect(200);
    await notas(body.accessToken).expect(401);
    await request(app.getHttpServer())
      .post('/auth/refresh-token')
      .send({ refreshToken: body.refreshToken })
      .expect(401);
  });

  it('una cuenta suspendida responde como una inexistente si no se acierta la contraseña', async () => {
    user.status = 'SUSPENDED';
    const suspended = await login('incorrecta').expect(401);
    const missing = await login('incorrecta', 'no-existe').expect(401);
    expect(suspended.body).toEqual(missing.body);
    const owner = await login(DNI).expect(401);
    expect(owner.body.message).toBe('Account is disabled');
  });

  it('no hay rutas públicas para crear administradores ni recuperar contraseñas', async () => {
    await request(app.getHttpServer()).get('/auth/bootstrap').expect(404);
    await request(app.getHttpServer()).post('/auth/bootstrap').send({}).expect(404);
    await request(app.getHttpServer()).post('/auth/forgot-password').send({}).expect(404);
  });

  it('acepta las sesiones abiertas antes de existir tokenVersion', async () => {
    const antiguo = new JwtService().sign(
      { sub: 'u1' },
      { secret: 'secreto-de-prueba' },
    );
    await notas(antiguo).expect(200);
    user.tokenVersion = 1;
    await notas(antiguo).expect(401);
  });

  it('sigue rechazando peticiones sin token', async () => {
    await request(app.getHttpServer()).get('/notas').expect(401);
    const falso = new JwtService().sign({ sub: 'u1' }, { secret: 'otro' });
    await notas(falso).expect(401);
    expect(() =>
      new JwtAuthGuard(new Reflector()).handleRequest(null, null),
    ).toThrow(UnauthorizedException);
  });

  it('bloquea una cuenta al undécimo intento sin afectar a las demás de la misma IP', async () => {
    for (let i = 0; i < 10; i++)
      await login('incorrecta', 'S2026001 ').expect(401);
    const res = await login(DNI).expect(429);
    expect(res.body.message).toContain('Demasiados intentos');
    await login('incorrecta', 's2026002').expect(401);
  });

  it('bloquea por IP a quien prueba muchas cuentas distintas', async () => {
    // Aquí importa el contador, no el hash, que tarda a propósito.
    const verify = jest.spyOn(passwords, 'verifyPassword').mockResolvedValue(false);
    for (let i = 0; i < 120; i++)
      await login('incorrecta', `alumno${i}`).expect(401);
    await login('incorrecta', 'alumno-nuevo').expect(429);
    expect(verify).toHaveBeenCalledTimes(120);
    verify.mockRestore();
  });
});

describe('claves del límite de intentos', () => {
  afterEach(() => delete process.env.RAILWAY_PROJECT_ID);

  it('identifica la cuenta sin distinguir mayúsculas ni espacios', () => {
    expect(accountKey({ body: { username: ' Ana.Perez ' } })).toBe(
      'cuenta:ana.perez',
    );
    expect(accountKey({ body: { email: 'ANA@colegio.pe' } })).toBe(
      'cuenta:ana@colegio.pe',
    );
    expect(accountKey({ ip: '1.1.1.1', body: { username: { $ne: 1 } } })).toBe(
      'sin-cuenta:1.1.1.1',
    );
  });

  it('solo confía en X-Real-IP dentro de Railway', () => {
    const req = { ip: '10.0.0.1', headers: { 'x-real-ip': '200.1.1.1' } };
    expect(clientIp(req)).toBe('10.0.0.1');
    process.env.RAILWAY_PROJECT_ID = 'x';
    expect(clientIp(req)).toBe('200.1.1.1');
  });
});
