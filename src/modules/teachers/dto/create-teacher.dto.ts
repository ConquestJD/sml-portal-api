import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { IsUsername, normalizeEmail, normalizeUsername } from '../../../common/utils/username.util';

export class CreateTeacherDto {
  @ApiPropertyOptional({
    description:
      'Opcional e ignorado en el alta: el usuario de acceso es el correo. El backend genera un username interno válido.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeUsername(value))
  @IsUsername()
  username?: string;

  @ApiProperty({ example: 'carlos.mendoza@colegio.edu.pe', description: 'Correo del docente. Obligatorio: es el usuario de acceso al portal.' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    description: 'Opcional e ignorado en el alta: la contraseña es el DNI del docente (solo dígitos).',
  })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiProperty({ example: 'Carlos' })
  @IsString()
  firstName!: string;

  @ApiProperty({ example: 'Mendoza' })
  @IsString()
  lastName!: string;

  @ApiProperty({
    example: '45678901',
    description: 'DNI del docente. Obligatorio: también es la contraseña inicial (solo dígitos).',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') : value))
  @IsString()
  @MinLength(8, { message: 'dni must have at least 8 digits' })
  dni!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  teacherCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  specialty?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bio?: string;
}

export class QueryTeachersDto {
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
