import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateUserDto } from './create-user.dto';

/**
 * Update no permite cambiar `username`, `password` ni `email` directamente.
 * - username: inmutable una vez creado (gestionarlo requiere un flujo dedicado).
 * - password: usar /auth/change-password o /users/:id/reset-password.
 * - email: gestionarlo con un endpoint dedicado (verificación).
 */
export class UpdateUserDto extends PartialType(
  OmitType(CreateUserDto, ['password', 'email', 'username'] as const),
) {}
