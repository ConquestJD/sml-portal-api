import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaymentStatus } from '@prisma/client';

export class QueryChildTasksDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;
}

export class QueryChildPaymentsDto {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;
}

export class CreateJustificationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Escribe el motivo.' })
  @MaxLength(2000)
  reason!: string;

  @ApiProperty({ example: '2026-03-15' })
  @IsDateString({}, { message: 'La fecha no es válida.' })
  date!: string;
}
