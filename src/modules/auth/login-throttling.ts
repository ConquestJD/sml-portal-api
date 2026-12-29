import type { ThrottlerOptions } from '@nestjs/throttler';
import {
  normalizeEmail,
  normalizeUsername,
} from '../../common/utils/username.util';

type ThrottledRequest = {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: { username?: unknown; email?: unknown };
};

const MINUTE = 60_000;

/** Railway pone la IP del visitante en X-Real-IP. Fuera de Railway esa cabecera la puede inventar cualquiera. */
export function clientIp(req: ThrottledRequest): string {
  const realIp = process.env.RAILWAY_PROJECT_ID
    ? req.headers?.['x-real-ip']
    : undefined;
  return (
    (typeof realIp === 'string' && realIp.trim()) || req.ip || 'desconocida'
  );
}

/** Cuenta que se intenta abrir, venga de donde venga la petición. */
export function accountKey(req: ThrottledRequest): string {
  const { username, email } = req.body ?? {};
  const id =
    (typeof username === 'string' && normalizeUsername(username)) ||
    (typeof email === 'string' && normalizeEmail(email));
  return id ? `cuenta:${id}` : `sin-cuenta:${clientIp(req)}`;
}

/**
 * Límites del inicio de sesión:
 *  - Por cuenta: frena a quien prueba muchas contraseñas contra una misma persona.
 *  - Por IP: frena a quien prueba muchas cuentas. Es amplio a propósito, porque todo el
 *    colegio sale a internet con la misma IP.
 */
export const LOGIN_THROTTLING: { errorMessage: string; throttlers: ThrottlerOptions[] } = {
  errorMessage: 'Demasiados intentos. Espera un minuto y vuelve a probar.',
  throttlers: [
    { name: 'ip', ttl: MINUTE, limit: 120, getTracker: (req) => clientIp(req) },
    {
      name: 'cuenta',
      ttl: MINUTE,
      limit: 10,
      getTracker: (req) => accountKey(req),
    },
  ],
};
