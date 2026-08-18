import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { SettingsService } from './settings.service';

class UpdateSettingsDto {
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  monthlyTuitionAmount!: number;

  @IsOptional()
  @IsBoolean()
  applyToPending?: boolean;
}

@ApiTags('Settings')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Obtener configuración del colegio' })
  get() {
    return this.settingsService.get();
  }

  @Put()
  @ApiOperation({ summary: 'Actualizar monto de pensión y, opcionalmente, cuotas pendientes' })
  update(@Body() dto: UpdateSettingsDto) {
    return this.settingsService.update(dto);
  }
}
