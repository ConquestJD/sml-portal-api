import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { TeachersService } from './teachers.service';
import { CreateTeacherDto, QueryTeachersDto, UpdateTeacherDto } from './dto/create-teacher.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

class AssignCourseDto {
  @ApiPropertyOptional()
  @IsString()
  courseId: string;

  @ApiPropertyOptional()
  @IsString()
  sectionId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  academicYearId?: string;
}

@ApiTags('Teachers')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('teachers')
export class TeachersController {
  constructor(private readonly teachersService: TeachersService) {}

  @Get()
  @ApiOperation({ summary: 'Listar profesores' })
  findAll(@Query() query: QueryTeachersDto) {
    return this.teachersService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Crear profesor' })
  create(@Body() dto: CreateTeacherDto) {
    return this.teachersService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener profesor por ID' })
  findOne(@Param('id') id: string) {
    return this.teachersService.findOne(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar datos del profesor' })
  update(@Param('id') id: string, @Body() dto: UpdateTeacherDto) {
    return this.teachersService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Desactivar cuenta del profesor' })
  remove(@Param('id') id: string) {
    return this.teachersService.remove(id);
  }

  @Get(':id/courses/active')
  @ApiOperation({ summary: 'Cursos activos del profesor' })
  getActiveCourses(@Param('id') id: string) {
    return this.teachersService.getActiveCourses(id);
  }

  @Get(':id/courses/history')
  @ApiOperation({ summary: 'Historial de cursos del profesor' })
  getCourseHistory(@Param('id') id: string) {
    return this.teachersService.getCourseHistory(id);
  }

  @Post(':id/courses')
  @ApiOperation({ summary: 'Asignar curso al profesor' })
  assignCourse(@Param('id') id: string, @Body() dto: AssignCourseDto) {
    return this.teachersService.assignCourse(id, dto);
  }

  @Delete(':id/courses/:courseId')
  @ApiOperation({ summary: 'Desasignar curso del profesor' })
  removeAssignment(@Param('id') id: string, @Param('courseId') courseId: string) {
    return this.teachersService.removeAssignment(id, courseId);
  }
}
