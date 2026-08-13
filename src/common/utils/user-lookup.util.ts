import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { isValidUsername } from './username.util';

/**
 * Valida que `username` y (opcionalmente) `email` no estén tomados por otro usuario.
 * Lanza ConflictException si ya existen.
 */
export async function assertUsernameAndEmailAvailable(
  prisma: PrismaService,
  username: string,
  email: string | undefined,
): Promise<void> {
  const [byUsername, byEmail] = await Promise.all([
    prisma.user.findUnique({ where: { username } }),
    email ? prisma.user.findUnique({ where: { email } }) : Promise.resolve(null),
  ]);
  if (byUsername) throw new ConflictException('Username already taken');
  if (byEmail) throw new ConflictException('Email already registered');
}

/** Username interno válido a partir del correo (el acceso al portal es el email). */
export async function allocateUsernameFromEmail(prisma: PrismaService, email: string): Promise<string> {
  const base = usernameBaseFromEmail(email);
  for (let i = 0; i < 25; i++) {
    const suffix = i === 0 ? '' : String(i + 1);
    const candidate = `${base.slice(0, 30 - suffix.length)}${suffix}`;
    if (!isValidUsername(candidate)) continue;
    const taken = await prisma.user.findUnique({ where: { username: candidate } });
    if (!taken) return candidate;
  }
  const fallback = `usr${Date.now().toString(36)}`.slice(0, 30);
  return isValidUsername(fallback) ? fallback : `usuario${Date.now().toString(36)}`.slice(0, 30);
}

function usernameBaseFromEmail(email: string): string {
  const local = (email.split('@')[0] || 'usuario')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '');
  let base = local.slice(0, 24);
  if (base.length < 3) base = `${base}usr`.slice(0, 24);
  if (base.length < 3) base = 'usuario';
  return base;
}
