import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { RoleName } from '@prisma/client';
import { IsUsername, normalizeEmail, normalizeUsername } from '../../../common/utils/username.util';

export class CreateUserDto {
  @ApiPropertyOptional({
    description:
      'Opcional e ignorado en el alta: el usuario de acceso es el correo. El backend genera un username interno válido.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeUsername(value))
  @IsUsername()
  username?: string;

  @ApiProperty({ example: 'juan.perez@colegio.edu.pe', description: 'Correo. Obligatorio: es el usuario de acceso al portal.' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    description: 'Opcional e ignorado en el alta: la contraseña es el DNI (solo dígitos).',
  })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiProperty({ example: 'Juan' })
  @IsString()
  firstName!: string;

  @ApiProperty({ example: 'Pérez' })
  @IsString()
  lastName!: string;

  @ApiProperty({
    example: '45678901',
    description: 'DNI. Obligatorio: también es la contraseña inicial (solo dígitos).',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') : value))
  @IsString()
  @MinLength(8, { message: 'dni must have at least 8 digits' })
  dni!: string;

  @ApiPropertyOptional({ example: '+51999999999' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ enum: RoleName })
  @IsEnum(RoleName)
  role!: RoleName;
}
