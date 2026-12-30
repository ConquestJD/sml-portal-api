import { Logger } from '@nestjs/common';

type Env = Record<string, unknown>;

const REQUIRED = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
const SECRETS = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];

/** Detiene el arranque si falta una variable sin la que la API no es segura. */
export function validateEnv(env: Env): Env {
  const text = (key: string) =>
    typeof env[key] === 'string' ? env[key].trim() : '';

  const missing = REQUIRED.filter((key) => !text(key));
  if (missing.length) {
    throw new Error(
      `Faltan variables de entorno obligatorias: ${missing.join(', ')}.`,
    );
  }

  if (text('NODE_ENV') === 'production') {
    const fromExample = SECRETS.filter((key) =>
      text(key).startsWith('change_me'),
    );
    if (fromExample.length) {
      throw new Error(
        `${fromExample.join(', ')} conserva el valor público de .env.example. Pon uno aleatorio.`,
      );
    }
    if (
      text(SECRETS[0]) === text(SECRETS[1]) ||
      SECRETS.some((key) => text(key).length < 32)
    ) {
      new Logger('Config').warn(
        'JWT_ACCESS_SECRET y JWT_REFRESH_SECRET deben ser distintos y tener al menos 32 caracteres.',
      );
    }
  }
  return env;
}
