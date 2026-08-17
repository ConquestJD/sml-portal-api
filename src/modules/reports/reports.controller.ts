import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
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
    description: 'Tipos: students, attendance, grades, enrollments, teachers, payments',
  })
  @ApiParam({ name: 'type', enum: ['students', 'attendance', 'grades', 'enrollments', 'teachers', 'payments'] })
  @ApiQuery({ name: 'academicYearId', required: false })
  @ApiQuery({ name: 'grade', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'startDate', required: false })
  @ApiQuery({ name: 'endDate', required: false })
  @ApiQuery({ name: 'periodId', required: false })
  generate(
    @Param('type') type: ReportType,
    @Query('academicYearId') academicYearId?: string,
    @Query('grade') grade?: string,
    @Query('status') status?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('periodId') periodId?: string,
  ) {
    return this.reportsService.generate(type, {
      academicYearId,
      grade,
      status,
      startDate,
      endDate,
      periodId,
    });
  }
}
