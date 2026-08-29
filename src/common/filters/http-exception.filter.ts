import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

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

    const dbDown = this.databaseUnavailable(exception);
    if (dbDown) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'DB_UNAVAILABLE';
      message = 'PostgreSQL no está en marcha. Inicia el servicio postgresql-x64-16 y vuelve a entrar.';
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
      code = HttpStatus[status] || 'HTTP_ERROR';
    } else if (exception instanceof Error) {
      message = exception.message;
      this.logger.error(exception.message, exception.stack);
    }

    const body = {
      success: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
      },
      path: request.url,
      timestamp: new Date().toISOString(),
    };

    response.status(status).json(body);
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
