import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Request, Response } from 'express';
import { duplicatedIndex } from '../utils/unique-conflict.util';

/** Errores de Prisma que son culpa de los datos enviados y no de un fallo del servidor. */
const PRISMA_ERRORS: Record<string, { status: HttpStatus; message: string }> = {
  P2002: { status: HttpStatus.CONFLICT, message: 'Ya existe un registro con esos datos.' },
  P2003: {
    status: HttpStatus.CONFLICT,
    message: 'El registro está relacionado con otros datos o hace referencia a uno que no existe.',
  },
  P2025: { status: HttpStatus.NOT_FOUND, message: 'El registro no existe.' },
};

/** Datos repetidos que se pueden nombrar a quien rellena el formulario. */
const DUPLICATED: [RegExp, string][] = [
  [/dni/, 'Ese DNI ya está registrado.'],
  [/email/, 'Ese correo ya está registrado.'],
];

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'Internal server error';
    let details: unknown;
    let id: string | undefined;

    const dbDown = this.databaseUnavailable(exception);
    if (dbDown) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'DB_UNAVAILABLE';
      message = 'El servicio no está disponible en este momento. Vuelve a intentarlo en unos minutos.';
      this.logger.error(dbDown);
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const r = res as Record<string, unknown>;
        message = (r.message as string) || message;
        details = r.errors || r.details;
      }
      if (message === 'File too large') message = 'Uno de los archivos supera el tamaño permitido.';
      code = HttpStatus[status] || 'HTTP_ERROR';
    } else {
      const known = this.clientError(exception);
      if (known) {
        status = known.status;
        code = HttpStatus[status] || 'HTTP_ERROR';
        message = known.message;
      } else {
        // El mensaje original puede llevar consultas o datos: solo sale en el registro, con el mismo código.
        id = randomBytes(4).toString('hex').toUpperCase();
        message = `Ha ocurrido un error inesperado. Si se repite, avisa a la administración con el código ${id}.`;
        const error = exception instanceof Error ? exception : new Error(String(exception));
        this.logger.error(`[${id}] ${request.method} ${request.path}: ${error.message}`, error.stack);
      }
    }

    const body = {
      success: false,
      error: {
        code,
        message,
        ...(id ? { id } : {}),
        ...(details ? { details } : {}),
      },
      path: request.url,
      timestamp: new Date().toISOString(),
    };

    response.status(status).json(body);
  }

  private clientError(exception: unknown): { status: HttpStatus; message: string } | null {
    const err = exception as { name?: string; code?: string; statusCode?: number } | null;
    if (err?.name === 'PrismaClientKnownRequestError') {
      const known = PRISMA_ERRORS[err.code ?? ''];
      const index = duplicatedIndex(err);
      const duplicated = DUPLICATED.find(([field]) => field.test(index));
      return duplicated ? { ...known, message: duplicated[1] } : (known ?? null);
    }
    // Errores de Express al leer la petición: JSON mal escrito, cuerpo demasiado grande…
    if (err?.statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
      return { status: err.statusCode, message: 'El envío supera el tamaño permitido.' };
    }
    if (err?.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return { status: err.statusCode, message: 'La petición no es válida.' };
    }
    return null;
  }

  private databaseUnavailable(exception: unknown): string | null {
    const chunks: string[] = [];
    let current: unknown = exception;
    for (let i = 0; i < 4 && current && typeof current === 'object'; i++) {
      const err = current as { message?: string; code?: string; cause?: unknown };
      if (err.message) chunks.push(err.message);
      if (err.code != null) chunks.push(String(err.code));
      current = err.cause;
    }
    const text = chunks.join(' ');
    if (/ECONNREFUSED|Can't reach database|P1001|P1017/i.test(text)) {
      return text || 'database unavailable';
    }
    return null;
  }
}
