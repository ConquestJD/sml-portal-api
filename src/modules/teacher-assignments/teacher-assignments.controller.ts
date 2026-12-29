import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import {
  TeacherAssignmentsService,
  CreateTeacherAssignmentDto,
  UpdateTeacherAssignmentDto,
} from './teacher-assignments.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';

@ApiTags('Teacher Assignments')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('teacher-assignments')
export class TeacherAssignmentsController {
  constructor(private readonly service: TeacherAssignmentsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar asignaciones docentes' })
  findAll() {
    return this.service.findAll();
  }

  @Post()
  @ApiOperation({ summary: 'Crear asignación docente' })
  create(@Body() dto: CreateTeacherAssignmentDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar asignación docente' })
  update(@Param('id') id: string, @Body() dto: UpdateTeacherAssignmentDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar asignación docente' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
