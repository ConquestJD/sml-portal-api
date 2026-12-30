import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import { R2Service } from './r2.service';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * Los archivos son privados. En cualquier respuesta, la clave interna (`bucketKey`) se quita y
 * `url` pasa a ser un enlace firmado que caduca, en lugar de la dirección permanente.
 * Se hace aquí, en un solo sitio, para que ningún endpoint pueda olvidarlo.
 */
@Injectable()
export class SignedFileUrlInterceptor implements NestInterceptor {
  constructor(private readonly r2: R2Service) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(mergeMap((value) => this.present(value)));
  }

  private async present(value: unknown): Promise<unknown> {
    if (Array.isArray(value))
      return Promise.all(value.map((item) => this.present(item)));
    if (!isPlainObject(value)) return value;

    const { bucketKey, ...rest } = value;
    const entries = await Promise.all(
      Object.entries(rest).map(
        async ([key, item]) => [key, await this.present(item)] as const,
      ),
    );
    const result = Object.fromEntries(entries);
    if (typeof bucketKey === 'string')
      result.url = await this.r2.trySignUrl(bucketKey);
    return result;
  }
}
