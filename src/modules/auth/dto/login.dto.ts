import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MinLength, ValidateIf } from 'class-validator';
import { normalizeEmail, normalizeUsername } from '../../../common/utils/username.util';

/**
 * Login acepta `username` O `email` + `password`.
 * Se requiere al menos uno de los dos identificadores.
 * Si se provee `username`, `email` es ignorado.
 */
export class LoginDto {
  @ApiPropertyOptional({ example: 'ana.garcia' })
  @Transform(({ value }) => normalizeUsername(value))
  @ValidateIf((o) => !o.email)
  @IsString({ message: 'username or email is required' })
  @IsNotEmpty({ message: 'username or email is required' })
  username?: string;

  @ApiPropertyOptional({ example: 'admin@colegio.edu.pe' })
  @Transform(({ value }) => normalizeEmail(value))
  @ValidateIf((o) => !o.username)
  @IsEmail({}, { message: 'username or email is required' })
  email?: string;

  @IsString()
  @MinLength(6)
  password!: string;
}
