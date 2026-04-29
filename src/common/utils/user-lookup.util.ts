import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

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
