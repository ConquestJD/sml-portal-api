import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SectionsService, CreateSectionDto, UpdateSectionDto } from './sections.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';

@ApiTags('Sections')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('sections')
export class SectionsController {
  constructor(private readonly sectionsService: SectionsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar secciones' })
  findAll(@Query('academicYearId') academicYearId?: string) {
    return this.sectionsService.findAll(academicYearId);
  }

  @Post()
  @ApiOperation({ summary: 'Crear sección' })
  create(@Body() dto: CreateSectionDto) {
    return this.sectionsService.create(dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar sección' })
  update(@Param('id') id: string, @Body() dto: UpdateSectionDto) {
    return this.sectionsService.update(id, dto);
  }
}
