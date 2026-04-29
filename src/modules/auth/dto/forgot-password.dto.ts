import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, ValidateIf } from 'class-validator';
import { normalizeEmail, normalizeUsername } from '../../../common/utils/username.util';

/**
 * Acepta `username` o `email`. Requiere al menos uno.
 */
export class ForgotPasswordDto {
  @ApiPropertyOptional({ example: 'ana.garcia' })
  @Transform(({ value }) => normalizeUsername(value))
  @ValidateIf((o) => !o.email)
  @IsString({ message: 'username or email is required' })
  @IsNotEmpty({ message: 'username or email is required' })
  username?: string;

  @ApiPropertyOptional({ example: 'user@colegio.edu.pe' })
  @Transform(({ value }) => normalizeEmail(value))
  @ValidateIf((o) => !o.username)
  @IsEmail({}, { message: 'username or email is required' })
  email?: string;
}
