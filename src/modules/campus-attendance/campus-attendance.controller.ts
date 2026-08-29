import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CampusAttendanceService } from './campus-attendance.service';

class ScanCampusAttendanceDto {
  @IsString()
  @MinLength(1, { message: 'El código del carnet es obligatorio' })
  code!: string;

  @IsOptional()
  @IsString()
  source?: string;
}

@ApiTags('Campus attendance')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('campus-attendance')
export class CampusAttendanceController {
  constructor(private readonly service: CampusAttendanceService) {}

  @Post('scan')
  @ApiOperation({ summary: 'Registrar ingreso al colegio con código de carnet (lector ZKB209)' })
  scan(@Body() dto: ScanCampusAttendanceDto) {
    return this.service.scan(dto.code, dto.source ?? 'zkb209');
  }

  @Get()
  @ApiOperation({ summary: 'Listar ingresos del día (America/Lima)' })
  list(@Query('date') date?: string) {
    return this.service.listByDate(date);
  }
}
