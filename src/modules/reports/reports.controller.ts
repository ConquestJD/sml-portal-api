import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { ReportsService, ReportType } from './reports.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get(':type')
  @ApiOperation({
    summary: 'Generar reporte por tipo',
    description: 'Tipos disponibles: students, attendance, grades, enrollments, teachers, payments',
  })
  @ApiParam({ name: 'type', enum: ['students', 'attendance', 'grades', 'enrollments', 'teachers', 'payments'] })
  generate(@Param('type') type: ReportType, @Query() filters: any) {
    return this.reportsService.generate(type, filters);
  }
}
