import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Redirect,
  UploadedFiles,
  UseInterceptors,
  Res,
  HttpStatus,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes, ApiBody, ApiParam } from '@nestjs/swagger';
import { Response } from 'express';
import { StudentsService } from './students.service';
import { CreateStudentDto, QueryStudentsDto } from './dto/create-student.dto';
import { AddParentToStudentDto } from './dto/add-parent.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Students')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('students')
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar estudiantes con filtros' })
  findAll(@Query() query: QueryStudentsDto) {
    return this.studentsService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Crear estudiante (crea usuario + perfil)' })
  create(@Body() dto: CreateStudentDto) {
    return this.studentsService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener estudiante por ID' })
  findOne(@Param('id') id: string) {
    return this.studentsService.findOne(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar datos del estudiante' })
  update(@Param('id') id: string, @Body() dto: Partial<CreateStudentDto>) {
    return this.studentsService.update(id, dto);
  }

  @Get(':id/academic-history')
  @ApiOperation({ summary: 'Historial académico del estudiante' })
  getAcademicHistory(@Param('id') id: string) {
    return this.studentsService.getAcademicHistory(id);
  }

  @Get(':id/grades')
  @ApiOperation({ summary: 'Notas del estudiante' })
  getGrades(@Param('id') id: string) {
    return this.studentsService.getGrades(id);
  }

  @Get(':id/attendance')
  @ApiOperation({ summary: 'Asistencia del estudiante' })
  getAttendance(@Param('id') id: string) {
    return this.studentsService.getAttendance(id);
  }

  @Get(':id/parents')
  @ApiOperation({ summary: 'Listar padres/tutores del estudiante' })
  getParents(@Param('id') id: string) {
    return this.studentsService.getParents(id);
  }

  @Post(':id/parents')
  @ApiOperation({ summary: 'Agregar padre/tutor al estudiante' })
  addParent(@Param('id') id: string, @Body() dto: AddParentToStudentDto) {
    return this.studentsService.addParent(id, dto);
  }

  @Delete(':id/parents/:parentId')
  @ApiOperation({ summary: 'Desvincular padre/tutor del estudiante' })
  removeParent(@Param('id') id: string, @Param('parentId') parentId: string) {
    return this.studentsService.removeParent(id, parentId);
  }

  @Get(':id/documents')
  @ApiOperation({ summary: 'Listar documentos del estudiante' })
  getDocuments(@Param('id') id: string) {
    return this.studentsService.getDocuments(id);
  }

  @Post(':id/documents')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: 20 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ description: 'Archivos a subir', schema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } } } } })
  @ApiOperation({ summary: 'Subir documentos del estudiante a R2' })
  uploadDocuments(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @CurrentUser() user: JwtPayload,
  ) {
    return this.studentsService.uploadDocument(id, files, user.sub);
  }

  @Delete(':id/documents/:docId')
  @ApiOperation({ summary: 'Eliminar documento del estudiante' })
  deleteDocument(@Param('id') id: string, @Param('docId') docId: string) {
    return this.studentsService.deleteDocument(id, docId);
  }

  @Get(':id/documents/:docId/download')
  @ApiOperation({ summary: 'Obtener URL firmada para descargar documento' })
  async downloadDocument(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Res() res: Response,
  ) {
    const url = await this.studentsService.downloadDocument(id, docId);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  @Post('import')
  @ApiOperation({ summary: 'Importar estudiantes masivamente (CSV/Excel)' })
  importBulk(@Body() body: any) {
    return this.studentsService.importBulk(body.records || []);
  }
}
