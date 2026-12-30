import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateGradeDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 20 })
  @IsOptional()
  @IsNumber({}, { message: 'La nota debe ser un número.' })
  @Min(0, { message: 'La nota debe estar entre 0 y 20.' })
  @Max(20, { message: 'La nota debe estar entre 0 y 20.' })
  score?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
