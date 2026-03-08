import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { EnrollmentsService, CreateEnrollmentDto, QueryEnrollmentsDto } from './enrollments.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { EnrollmentStatus } from '@prisma/client';
import { IsEnum } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

class UpdateEnrollmentDto {
  @ApiProperty({ enum: EnrollmentStatus }) @IsEnum(EnrollmentStatus) status: EnrollmentStatus;
}

@ApiTags('Enrollments')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('enrollments')
export class EnrollmentsController {
  constructor(private readonly enrollmentsService: EnrollmentsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar matrículas' })
  findAll(@Query() query: QueryEnrollmentsDto) {
    return this.enrollmentsService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Crear matrícula' })
  create(@Body() dto: CreateEnrollmentDto) {
    return this.enrollmentsService.create(dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar estado de matrícula' })
  update(@Param('id') id: string, @Body() dto: UpdateEnrollmentDto) {
    return this.enrollmentsService.update(id, dto);
  }
}
