import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { CourseStatus } from '@prisma/client';
import { IsValidSchedule, ScheduleSlotDto } from './schedule-slot.dto';

const HEX_COLOR_REGEX = /^#([0-9a-fA-F]{6})$/;

export class CreateCourseDto {
  @ApiProperty({ example: 'Matemáticas I' })
  @IsString()
  name!: string;

  @ApiProperty({ example: 'MAT-101' })
  @IsString()
  code!: string;

  /** @deprecated El panel admin ya no envía este campo. Se mantiene por compatibilidad. */
  @ApiPropertyOptional({ deprecated: true })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '1ro Secundaria' })
  @IsOptional()
  @IsString()
  grade?: string;

  @ApiPropertyOptional({ example: 'Secundaria' })
  @IsOptional()
  @IsString()
  level?: string;

  /** @deprecated El panel admin ya no envía horas semanales. */
  @ApiPropertyOptional({ deprecated: true })
  @IsOptional()
  @IsNumber()
  hours?: number;

  /** @deprecated Manejado internamente (archivar). */
  @ApiPropertyOptional({ enum: CourseStatus, deprecated: true })
  @IsOptional()
  @IsEnum(CourseStatus)
  status?: CourseStatus;

  @ApiPropertyOptional({
    type: [ScheduleSlotDto],
    description:
      'Bloques horarios del curso. Un mismo día no puede tener bloques solapados y startTime < endTime.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ScheduleSlotDto)
  @IsValidSchedule()
  schedule?: ScheduleSlotDto[];

  @ApiPropertyOptional({ example: '#3b82f6', description: 'Color hexadecimal (#RRGGBB)' })
  @IsOptional()
  @IsString()
  @Matches(HEX_COLOR_REGEX, { message: 'color must be a hex color in the form #RRGGBB' })
  color?: string;
}
