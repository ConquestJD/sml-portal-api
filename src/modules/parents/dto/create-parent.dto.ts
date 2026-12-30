import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { IsUsername, normalizeEmail, normalizeUsername } from '../../../common/utils/username.util';

export class CreateParentDto {
  @ApiPropertyOptional({
    description:
      'Opcional e ignorado en el alta: el usuario de acceso es el correo. El backend genera un username interno válido.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeUsername(value))
  @IsUsername()
  username?: string;

  @ApiProperty({ example: 'luis.garcia@correo.com', description: 'Correo del apoderado. Obligatorio: es el usuario de acceso al portal.' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    description: 'Opcional e ignorado en el alta: la contraseña temporal la genera el servidor.',
  })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiProperty({ example: 'Luis' })
  @IsString()
  firstName!: string;

  @ApiProperty({ example: 'García' })
  @IsString()
  lastName!: string;

  @ApiProperty({
    example: '45678901',
    description: 'DNI del apoderado. Obligatorio (solo dígitos).',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') : value))
  @IsString()
  @MinLength(8, { message: 'dni must have at least 8 digits' })
  dni!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: 'Padre' })
  @IsOptional()
  @IsString()
  relationship?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  occupation?: string;
}

export class UpdateParentDto extends PartialType(CreateParentDto) {}

export class QueryParentsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  grade?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  pageSize?: number = 20;
}
