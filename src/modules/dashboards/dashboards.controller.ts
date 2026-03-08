import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { DashboardsService } from './dashboards.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Dashboards')
@ApiBearerAuth('access-token')
@Controller('dashboard')
export class DashboardsController {
  constructor(private readonly dashboardsService: DashboardsService) {}

  @Get('student')
  @Roles(Role.STUDENT)
  @ApiOperation({ summary: 'Dashboard del estudiante' })
  studentDashboard(@CurrentUser() user: JwtPayload) {
    return this.dashboardsService.getStudentDashboard(user.sub);
  }

  @Get('teacher')
  @Roles(Role.TEACHER)
  @ApiOperation({ summary: 'Dashboard del profesor' })
  teacherDashboard(@CurrentUser() user: JwtPayload) {
    return this.dashboardsService.getTeacherDashboard(user.sub);
  }

  @Get('admin')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Dashboard del administrador' })
  adminDashboard() {
    return this.dashboardsService.getAdminDashboard();
  }

  @Get('parent')
  @Roles(Role.PARENT)
  @ApiQuery({ name: 'childId', required: false })
  @ApiOperation({ summary: 'Dashboard del padre (filtro por hijo opcional)' })
  parentDashboard(@CurrentUser() user: JwtPayload, @Query('childId') childId?: string) {
    return this.dashboardsService.getParentDashboard(user.sub, childId);
  }
}
