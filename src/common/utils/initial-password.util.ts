import { randomInt } from 'crypto';

/** Sin caracteres que se confunden al leerlos o dictarlos: 0 y O, 1, l e I. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** Contraseña de un solo uso para cuentas nuevas y reseteos. Quien la recibe debe cambiarla al entrar. */
export function generateTemporaryPassword(): string {
  const block = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${block()}-${block()}-${block()}`;
}

/**
 * Antes la contraseña inicial era el DNI. Una contraseña hecha solo de números es, por tanto,
 * esa o una igual de fácil de adivinar: en ambos casos hay que cambiarla.
 */
export function isInitialLikePassword(password: string): boolean {
  return /^\d+$/.test(password);
}
