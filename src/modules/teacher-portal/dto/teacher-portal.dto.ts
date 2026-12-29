import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AttendanceStatus, TaskStatus } from '@prisma/client';

const MAX_RECORDS = 500;

/** Los formularios envían los campos vacíos como texto vacío: equivale a no enviarlos. */
const emptyAsMissing = () =>
  Transform(({ value }: { value: unknown }) => (value === '' ? undefined : value));

// ── Consultas

export class QueryTeacherCoursesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  period?: string;
}

export class QueryTeacherTasksDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;
}

export class QuerySubmissionsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;
}

// ── Tareas y entregas

export class CreateTaskDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'El título es obligatorio.' })
  @MaxLength(300)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @ApiPropertyOptional()
  @emptyAsMissing()
  @IsOptional()
  @IsDateString({}, { message: 'La fecha de entrega no es válida.' })
  dueDate?: string;

  @ApiPropertyOptional({ default: 20 })
  @emptyAsMissing()
  @IsOptional()
  @IsNumber({}, { message: 'El puntaje máximo debe ser un número.' })
  @Min(0)
  @Max(1000)
  maxScore?: number;

  @ApiPropertyOptional({ default: 1 })
  @emptyAsMissing()
  @IsOptional()
  @IsNumber({}, { message: 'El número de entregas no es válido.' })
  maxSubmissions?: number;

  @ApiPropertyOptional({ example: 'archivo' })
  @IsOptional()
  @IsString()
  deliveryType?: string;

  @ApiPropertyOptional({ enum: TaskStatus })
  @emptyAsMissing()
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  unitId?: string | null;
}

export class UpdateTaskDto extends PartialType(CreateTaskDto) {}

/** El máximo depende de la tarea y lo comprueba el servicio. */
export class GradeSubmissionDto {
  @ApiProperty({ minimum: 0 })
  @IsNumber({}, { message: 'La nota debe ser un número.' })
  @Min(0, { message: 'La nota no puede ser negativa.' })
  score!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  feedback?: string;
}

export class GradeStudentSubmissionDto extends GradeSubmissionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  studentId!: string;
}

// ── Asistencia

export class AttendanceRecordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @ApiProperty({ example: '2026-03-15' })
  @IsDateString({}, { message: 'La fecha no es válida.' })
  date!: string;

  @ApiProperty({ enum: AttendanceStatus })
  @IsEnum(AttendanceStatus)
  status!: AttendanceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class SaveAttendanceDto {
  @ApiProperty({ type: [AttendanceRecordDto] })
  @IsArray({ message: 'Falta la lista de asistencia.' })
  @ArrayNotEmpty({ message: 'Falta la lista de asistencia.' })
  @ArrayMaxSize(MAX_RECORDS)
  @ValidateNested({ each: true })
  @Type(() => AttendanceRecordDto)
  records!: AttendanceRecordDto[];
}

// ── Notas y exámenes

export class ScoreRecordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Falta el estudiante.' })
  studentId!: string;

  @ApiProperty({ minimum: 0, maximum: 20 })
  @IsNumber({}, { message: 'La nota debe ser un número.' })
  @Min(0, { message: 'La nota debe estar entre 0 y 20.' })
  @Max(20, { message: 'La nota debe estar entre 0 y 20.' })
  score!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class SaveGradeDto extends ScoreRecordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Falta el bimestre.' })
  periodId!: string;
}

export class SaveExamScoresDto {
  @ApiProperty({ type: [ScoreRecordDto] })
  @IsArray({ message: 'No hay notas para guardar.' })
  @ArrayNotEmpty({ message: 'No hay notas para guardar.' })
  @ArrayMaxSize(MAX_RECORDS)
  @ValidateNested({ each: true })
  @Type(() => ScoreRecordDto)
  records!: ScoreRecordDto[];
}

export class SaveGradesBulkDto extends SaveExamScoresDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Falta el bimestre.' })
  periodId!: string;
}

export class CreateExamDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'El título es obligatorio.' })
  @MaxLength(300)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @ApiProperty()
  @IsDateString({}, { message: 'La fecha del examen no es válida.' })
  examDate!: string;

  @ApiPropertyOptional({ default: 20, maximum: 20 })
  @emptyAsMissing()
  @IsOptional()
  @IsNumber({}, { message: 'El puntaje máximo debe ser un número.' })
  @Min(0)
  @Max(20)
  maxScore?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  periodId?: string | null;
}

export class UpdateExamDto extends PartialType(CreateExamDto) {}

// ── Materiales, comunicados y perfil

export class SaveMaterialDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  periodId?: string | null;
}

export class CreateCourseAnnouncementDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'El título es obligatorio.' })
  @MaxLength(300)
  title!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Escribe el comunicado.' })
  @MaxLength(20000)
  content!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priority?: string;
}

export class UpdateTeacherProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  bio?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;
}
