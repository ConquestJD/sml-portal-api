import { BadRequestException, Logger } from '@nestjs/common';
import { GlobalExceptionFilter } from './http-exception.filter';

function respond(exception: unknown) {
  const sent: { status?: number; body?: any } = {};
  const response = {
    status: (status: number) => {
      sent.status = status;
      return { json: (body: unknown) => (sent.body = body) };
    },
  };
  const request = { url: '/api/v1/x?dni=1', path: '/api/v1/x', method: 'GET' };
  new GlobalExceptionFilter().catch(exception, {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as any);
  return sent;
}

describe('GlobalExceptionFilter', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('un fallo interno sale con un código; el detalle queda en el registro', () => {
    const { status, body } = respond(new Error('Invalid `prisma.user.findMany()` en C:/app/users.ts'));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toMatch(/prisma|users\.ts/);
    expect(body.error.message).toContain(body.error.id);
    expect(logged.mock.calls[0][0]).toContain(body.error.id);
    expect(logged.mock.calls[0][0]).toContain('prisma.user.findMany');
    expect(logged.mock.calls[0][0]).not.toContain('dni');
  });

  it('no dice qué base de datos hay detrás', () => {
    const { status, body } = respond(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    expect(status).toBe(503);
    expect(JSON.stringify(body)).not.toMatch(/postgres|5432/i);
  });

  it('explica los errores que causan los datos enviados', () => {
    const prisma = (code: string) => Object.assign(new Error('detalle'), { name: 'PrismaClientKnownRequestError', code });
    expect(respond(prisma('P2002')).status).toBe(409);
    const duplicated = (index: string) =>
      respond(
        Object.assign(prisma('P2002'), { meta: { driverAdapterError: { cause: { constraint: { index } } } } }),
      ).body.error.message;
    expect(duplicated('Student_dni_key')).toBe('Ese DNI ya está registrado.');
    expect(duplicated('User_email_key')).toBe('Ese correo ya está registrado.');
    expect(duplicated('Course_code_key')).toBe('Ya existe un registro con esos datos.');
    expect(respond(prisma('P2025')).status).toBe(404);
    expect(respond(prisma('P2010')).status).toBe(500);
    expect(respond(Object.assign(new Error('Unexpected token'), { statusCode: 400 }))).toMatchObject({
      status: 400,
      body: { error: { message: 'La petición no es válida.' } },
    });
    expect(respond(new BadRequestException('Falta el bimestre.')).body.error.message).toBe('Falta el bimestre.');
  });
});
