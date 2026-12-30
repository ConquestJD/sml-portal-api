import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsEmail, IsEnum, IsObject, IsOptional, IsString, MinLength } from 'class-validator';
import { StudentStatus } from '@prisma/client';
import { IsUsername, normalizeEmail, normalizeUsername } from '../../../common/utils/username.util';

export class CreateStudentDto {
  @ApiPropertyOptional({
    example: 's2026001',
    description:
      'Opcional e ignorado en el alta: el backend genera el usuario y el código como s + año + correlativo (s2026001).',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeUsername(value))
  @IsUsername()
  username?: string;

  @ApiPropertyOptional({ example: 'ana.garcia@colegio.edu.pe' })
  @IsOptional()
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description: 'Opcional e ignorado en el alta: la contraseña temporal la genera el servidor.',
  })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiProperty({ example: 'Ana' })
  @IsString()
  firstName!: string;

  @ApiProperty({ example: 'García' })
  @IsString()
  lastName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({
    example: 's2026001',
    description: 'Opcional e ignorado en el alta: se genera igual que el username (sYYYYNNN).',
  })
  @IsOptional()
  @IsString()
  studentCode?: string;

  @ApiProperty({ example: '74123456', description: 'DNI del alumno. Obligatorio (solo dígitos).' })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') : value))
  @IsString()
  @MinLength(8, { message: 'dni must have at least 8 digits' })
  dni!: string;

  @ApiPropertyOptional({ example: '2010-05-15' })
  @IsOptional()
  @IsDateString()
  birthDate?: string;

  @ApiPropertyOptional({ enum: ['M', 'F', 'OTHER'] })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bloodType?: string;

  @ApiPropertyOptional({ example: '1ro Primaria' })
  @IsOptional()
  @IsString()
  grade?: string;

  @ApiPropertyOptional({ example: 'Primaria' })
  @IsOptional()
  @IsString()
  level?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  medicalNotes?: string;
}

export class UpdateStudentDto extends PartialType(CreateStudentDto) {}

export class ImportStudentsDto {
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsObject({ each: true })
  records?: Record<string, unknown>[];
}

export class QueryStudentsDto {
  @ApiPropertyOptional({ example: '1ro Primaria' })
  @IsOptional()
  @IsString()
  grade?: string;

  @ApiPropertyOptional({ example: 'Primaria' })
  @IsOptional()
  @IsString()
  level?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  section?: string;

  @ApiPropertyOptional({ enum: StudentStatus })
  @IsOptional()
  @IsEnum(StudentStatus)
  status?: StudentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  academicYearId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  pageSize?: number = 20;
}
