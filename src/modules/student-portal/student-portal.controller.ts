import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { Response } from 'express';
import { DocumentsPipe, PHOTO_UPLOAD, uploadLimit } from '../files/uploads';
import { StudentPortalService } from './student-portal.service';
import {
  QueryStudentAttendanceDto,
  QueryStudentCoursesDto,
  QueryStudentGradesDto,
  QueryStudentTasksDto,
  SubmitTaskDto,
  UpdateStudentSettingsDto,
} from './dto/student-portal.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Student Portal')
@ApiBearerAuth('access-token')
@Roles(Role.STUDENT)
@Controller('student')
export class StudentPortalController {
  constructor(private readonly service: StudentPortalService) {}

  @Get('activity')
  @ApiOperation({ summary: 'Línea de tiempo de actividad de mis cursos' })
  getActivity(@CurrentUser() user: JwtPayload, @Query('courseId') courseId?: string) {
    return this.service.getActivity(user.sub, courseId);
  }

  // ── COURSES ────────────────────────────────────────────────────────────────

  @Get('courses')
  @ApiOperation({ summary: 'Mis cursos' })
  getCourses(@CurrentUser() user: JwtPayload, @Query() query: QueryStudentCoursesDto) {
    return this.service.getCourses(user.sub, query);
  }

  @Get('courses/:courseId')
  @ApiOperation({ summary: 'Detalle de mi curso' })
  getCourse(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourse(user.sub, courseId);
  }

  @Get('courses/:courseId/units')
  @ApiOperation({ summary: 'Unidades del curso' })
  getCourseUnits(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourseUnits(user.sub, courseId);
  }

  @Get('courses/:courseId/tasks')
  @ApiOperation({ summary: 'Tareas del curso' })
  getCourseTasks(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourseTasks(user.sub, courseId);
  }

  @Get('courses/:courseId/grades')
  @ApiOperation({ summary: 'Notas del curso' })
  getCourseGrades(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourseGrades(user.sub, courseId);
  }

  @Get('courses/:courseId/exams')
  @ApiOperation({ summary: 'Exámenes del curso (con mi nota)' })
  getCourseExams(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourseExams(user.sub, courseId);
  }

  @Get('exams')
  @ApiOperation({ summary: 'Todos mis exámenes' })
  getExams(@CurrentUser() user: JwtPayload) {
    return this.service.getExams(user.sub);
  }

  @Get('courses/:courseId/materials')
  @ApiOperation({ summary: 'Archivo del curso (bimestres y materiales)' })
  getCourseMaterials(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourseMaterials(user.sub, courseId);
  }

  @Get('courses/:courseId/materials/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo de material del curso (id del archivo)' })
  async downloadCourseMaterial(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadCourseMaterial(user.sub, courseId, fileId);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  // ── TASKS ──────────────────────────────────────────────────────────────────

  @Get('tasks')
  @ApiOperation({ summary: 'Todas mis tareas' })
  getTasks(@CurrentUser() user: JwtPayload, @Query() query: QueryStudentTasksDto) {
    return this.service.getTasks(user.sub, query);
  }

  @Get('tasks/:id')
  @ApiOperation({ summary: 'Detalle de tarea' })
  getTask(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.getTask(user.sub, id);
  }

  @Post('tasks/:id/submit')
  @UseInterceptors(FilesInterceptor('files', 5, uploadLimit(25)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Entregar tarea' })
  submitTask(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: SubmitTaskDto,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
  ) {
    return this.service.submitTask(user.sub, id, body?.content, files);
  }

  @Get('tasks/:id/submission-attachments/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo de mi entrega' })
  async downloadSubmissionAttachment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadSubmissionAttachment(user.sub, id, fileId);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  @Get('tasks/:id/materials/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo adjunto de tarea' })
  async downloadTaskMaterial(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadTaskMaterial(user.sub, id, fileId);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  // ── GRADES & ATTENDANCE ────────────────────────────────────────────────────

  @Get('grades')
  @ApiOperation({ summary: 'Mis notas' })
  getGrades(@CurrentUser() user: JwtPayload, @Query() query: QueryStudentGradesDto) {
    return this.service.getGrades(user.sub, query);
  }

  @Get('grades/export')
  @ApiOperation({ summary: 'Exportar boletín de notas (PDF/Excel)' })
  exportGrades(@CurrentUser() user: JwtPayload, @Query('period') period?: string) {
    return this.service.exportGrades(user.sub, period);
  }

  @Get('attendance')
  @ApiOperation({ summary: 'Mi asistencia' })
  getAttendance(@CurrentUser() user: JwtPayload, @Query() query: QueryStudentAttendanceDto) {
    return this.service.getAttendance(user.sub, query);
  }

  // ── PROFILE ────────────────────────────────────────────────────────────────

  @Get('profile')
  @ApiOperation({ summary: 'Mi perfil' })
  getProfile(@CurrentUser() user: JwtPayload) {
    return this.service.getProfile(user.sub);
  }

  @Post('profile/photo')
  @UseInterceptors(FileInterceptor('photo', PHOTO_UPLOAD))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir foto de perfil' })
  uploadProfilePhoto(@CurrentUser() user: JwtPayload, @UploadedFile() file: Express.Multer.File) {
    return this.service.uploadProfilePhoto(user.sub, file);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Obtener configuración del estudiante' })
  getSettings(@CurrentUser() user: JwtPayload) {
    return this.service.getSettings(user.sub);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Actualizar configuración del estudiante' })
  updateSettings(@CurrentUser() user: JwtPayload, @Body() body: UpdateStudentSettingsDto) {
    return this.service.updateSettings(user.sub, body);
  }
}
