import {
  Body,
  Controller,
  Delete,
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
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiConsumes,
  ApiQuery,
} from '@nestjs/swagger';
import { Response } from 'express';
import { DocumentsPipe, PHOTO_UPLOAD, uploadLimit } from '../files/uploads';
import { TeacherPortalService } from './teacher-portal.service';
import { UpdateGradeDto } from './dto/update-grade.dto';
import {
  CreateCourseAnnouncementDto,
  CreateExamDto,
  CreateTaskDto,
  GradeStudentSubmissionDto,
  GradeSubmissionDto,
  QuerySubmissionsDto,
  QueryTeacherCoursesDto,
  QueryTeacherTasksDto,
  SaveAttendanceDto,
  SaveExamScoresDto,
  SaveGradeDto,
  SaveGradesBulkDto,
  SaveMaterialDto,
  UpdateExamDto,
  UpdateTaskDto,
  UpdateTeacherProfileDto,
} from './dto/teacher-portal.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Teacher Portal')
@ApiBearerAuth('access-token')
@Roles(Role.TEACHER)
@Controller('teacher')
export class TeacherPortalController {
  constructor(private readonly service: TeacherPortalService) {}

  // ── COURSES ────────────────────────────────────────────────────────────────

  @Get('courses')
  @ApiOperation({ summary: 'Mis cursos activos' })
  getCourses(@CurrentUser() user: JwtPayload, @Query() query: QueryTeacherCoursesDto) {
    return this.service.getCourses(user.sub, query);
  }

  @Get('activity')
  @ApiOperation({ summary: 'Línea de tiempo de actividad de los cursos' })
  @ApiQuery({ name: 'courseId', required: false, type: String })
  getActivity(@CurrentUser() user: JwtPayload, @Query('courseId') courseId?: string) {
    return this.service.getActivity(user.sub, courseId);
  }

  @Get('courses/:courseId')
  @ApiOperation({ summary: 'Detalle de mi curso' })
  getCourse(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourse(user.sub, courseId);
  }

  @Get('courses/:courseId/periods')
  @ApiOperation({ summary: 'Periodos del año lectivo de la asignación' })
  getCoursePeriods(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCoursePeriods(user.sub, courseId);
  }

  @Get('courses/:courseId/students')
  @ApiOperation({
    summary: 'Estudiantes del curso',
    description:
      'Lista los estudiantes activos cuyo grade (y level, si aplica) coincide con el del curso vinculado a la asignación docente. Acepta filtros opcionales `search`, `grade` y `level` que se aplican en servidor.',
  })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'grade', required: false, type: String })
  @ApiQuery({ name: 'level', required: false, type: String })
  getCourseStudents(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Query('search') search?: string,
    @Query('grade') grade?: string,
    @Query('level') level?: string,
  ) {
    return this.service.getCourseStudents(user.sub, courseId, { search, grade, level });
  }

  @Get('courses/:courseId/students/:studentId')
  @ApiOperation({ summary: 'Detalle de estudiante en el curso' })
  getCourseStudent(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('studentId') studentId: string,
  ) {
    return this.service.getCourseStudent(user.sub, courseId, studentId);
  }

  // ── TASKS ──────────────────────────────────────────────────────────────────

  @Get('courses/:courseId/tasks')
  @ApiOperation({ summary: 'Listar tareas del curso' })
  getTasks(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Query() query: QueryTeacherTasksDto) {
    return this.service.getTasks(user.sub, courseId, query);
  }

  @Get('courses/:courseId/tasks/:taskId')
  @ApiOperation({ summary: 'Detalle de tarea' })
  getTask(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Param('taskId') taskId: string) {
    return this.service.getTask(user.sub, courseId, taskId);
  }

  @Post('courses/:courseId/tasks')
  @UseInterceptors(FilesInterceptor('files', 5, uploadLimit(25)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Crear tarea (con adjuntos opcionales)' })
  createTask(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Body() body: CreateTaskDto,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
  ) {
    return this.service.createTask(user.sub, courseId, body, files);
  }

  @Put('courses/:courseId/tasks/:taskId')
  @ApiOperation({ summary: 'Actualizar tarea' })
  updateTask(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Body() body: UpdateTaskDto,
  ) {
    return this.service.updateTask(user.sub, courseId, taskId, body);
  }

  @Delete('courses/:courseId/tasks/:taskId')
  @ApiOperation({ summary: 'Eliminar tarea' })
  deleteTask(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.service.deleteTask(user.sub, courseId, taskId);
  }

  // ── SUBMISSIONS ────────────────────────────────────────────────────────────

  @Get('courses/:courseId/tasks/:taskId/submissions')
  @ApiOperation({ summary: 'Listar entregas de una tarea' })
  getSubmissions(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Query() query: QuerySubmissionsDto,
  ) {
    return this.service.getSubmissions(user.sub, courseId, taskId, query);
  }

  @Put('courses/:courseId/tasks/:taskId/submissions/:submissionId/grade')
  @ApiOperation({ summary: 'Calificar entrega' })
  gradeSubmission(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Param('submissionId') submissionId: string,
    @Body() body: GradeSubmissionDto,
  ) {
    return this.service.gradeSubmission(user.sub, courseId, taskId, submissionId, body);
  }

  @Delete('courses/:courseId/tasks/:taskId/submissions/:submissionId/grade')
  @ApiOperation({ summary: 'Quitar la nota de una entrega (la entrega y sus archivos se conservan)' })
  deleteSubmissionGrade(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Param('submissionId') submissionId: string,
  ) {
    return this.service.deleteSubmissionGrade(user.sub, courseId, taskId, submissionId);
  }

  @Post('courses/:courseId/tasks/:taskId/submissions/grade-student')
  @ApiOperation({ summary: 'Calificar por estudiante (tarea en clase sin entrega previa o actualizar nota)' })
  gradeStudentSubmission(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Body() body: GradeStudentSubmissionDto,
  ) {
    return this.service.gradeStudentSubmission(user.sub, courseId, taskId, body);
  }

  @Get('courses/:courseId/tasks/:taskId/submissions/:submissionId/attachments/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo de una entrega de estudiante' })
  async downloadSubmissionAttachmentFromAnchoredPath(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Param('submissionId') submissionId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadSubmissionAttachmentForTeacher(
      user.sub,
      courseId,
      taskId,
      submissionId,
      fileId,
    );
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  @Get('courses/:courseId/tasks/:taskId/submissions/:submissionId/files/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo de entrega (alias files)' })
  async downloadSubmissionFileSynonym(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Param('submissionId') submissionId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadSubmissionAttachmentForTeacher(
      user.sub,
      courseId,
      taskId,
      submissionId,
      fileId,
    );
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  @Get('courses/:courseId/tasks/:taskId/submission-attachments/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo de entrega (solo taskId + fileId)' })
  async downloadSubmissionAttachmentByTask(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('taskId') taskId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadSubmissionAttachmentForTeacherByTaskFile(
      user.sub,
      courseId,
      taskId,
      fileId,
    );
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  // ── ATTENDANCE ─────────────────────────────────────────────────────────────

  @Get('courses/:courseId/attendance')
  @ApiOperation({ summary: 'Asistencia del curso por fecha' })
  getAttendance(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Query('date') date?: string) {
    return this.service.getAttendance(user.sub, courseId, date);
  }

  @Post('courses/:courseId/attendance')
  @ApiOperation({ summary: 'Registrar/actualizar asistencia' })
  saveAttendance(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Body() body: SaveAttendanceDto) {
    return this.service.saveAttendance(user.sub, courseId, body.records);
  }

  @Get('courses/:courseId/attendance/history')
  @ApiOperation({ summary: 'Historial resumido de asistencia' })
  getAttendanceHistory(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getAttendanceHistory(user.sub, courseId);
  }

  // ── GRADES ─────────────────────────────────────────────────────────────────

  @Get('courses/:courseId/grades')
  @ApiOperation({ summary: 'Notas del curso' })
  getGrades(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getGrades(user.sub, courseId);
  }

  @Post('courses/:courseId/grades')
  @ApiOperation({ summary: 'Registrar/actualizar nota' })
  saveGrade(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Body() body: SaveGradeDto) {
    return this.service.saveGrade(user.sub, courseId, body);
  }

  @Put('courses/:courseId/grades/:gradeId')
  @ApiOperation({ summary: 'Actualizar nota existente' })
  updateGrade(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('gradeId') gradeId: string,
    @Body() dto: UpdateGradeDto,
  ) {
    return this.service.updateGrade(user.sub, courseId, gradeId, dto);
  }

  @Delete('courses/:courseId/grades/:gradeId')
  @ApiOperation({ summary: 'Eliminar nota de un bimestre' })
  deleteGrade(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('gradeId') gradeId: string,
  ) {
    return this.service.deleteGrade(user.sub, courseId, gradeId);
  }

  @Post('courses/:courseId/grades/bulk')
  @ApiOperation({ summary: 'Registrar notas de un bimestre en lote' })
  saveGradesBulk(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Body() body: SaveGradesBulkDto) {
    return this.service.saveGradesBulk(user.sub, courseId, body);
  }

  // ── EXAMS ──────────────────────────────────────────────────────────────────

  @Get('courses/:courseId/exams')
  @ApiOperation({ summary: 'Listar exámenes del curso' })
  getExams(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getExams(user.sub, courseId);
  }

  @Get('courses/:courseId/exams/:examId')
  @ApiOperation({ summary: 'Detalle de un examen' })
  getExam(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('examId') examId: string,
  ) {
    return this.service.getExam(user.sub, courseId, examId);
  }

  @Post('courses/:courseId/exams')
  @ApiOperation({ summary: 'Crear examen' })
  createExam(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string, @Body() body: CreateExamDto) {
    return this.service.createExam(user.sub, courseId, body);
  }

  @Put('courses/:courseId/exams/:examId')
  @ApiOperation({ summary: 'Actualizar examen' })
  updateExam(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('examId') examId: string,
    @Body() body: UpdateExamDto,
  ) {
    return this.service.updateExam(user.sub, courseId, examId, body);
  }

  @Delete('courses/:courseId/exams/:examId')
  @ApiOperation({ summary: 'Eliminar examen' })
  deleteExam(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('examId') examId: string,
  ) {
    return this.service.deleteExam(user.sub, courseId, examId);
  }

  @Post('courses/:courseId/exams/:examId/scores')
  @ApiOperation({ summary: 'Guardar notas de un examen' })
  saveExamScores(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('examId') examId: string,
    @Body() body: SaveExamScoresDto,
  ) {
    return this.service.saveExamScores(user.sub, courseId, examId, body);
  }

  @Delete('courses/:courseId/exams/:examId/scores/:studentId')
  @ApiOperation({ summary: 'Eliminar la nota de un alumno en un examen' })
  deleteExamScore(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('examId') examId: string,
    @Param('studentId') studentId: string,
  ) {
    return this.service.deleteExamScore(user.sub, courseId, examId, studentId);
  }

  // ── MATERIALS ──────────────────────────────────────────────────────────────

  @Get('courses/:courseId/materials')
  @ApiOperation({ summary: 'Materiales del curso' })
  getMaterials(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getMaterials(user.sub, courseId);
  }

  @Post('courses/:courseId/materials')
  @UseInterceptors(FilesInterceptor('files', 10, uploadLimit(50)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir material al curso' })
  createMaterial(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Body() body: SaveMaterialDto,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
  ) {
    return this.service.createMaterial(user.sub, courseId, body, files);
  }

  @Put('courses/:courseId/materials/:materialId')
  @ApiOperation({ summary: 'Actualizar material' })
  updateMaterial(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('materialId') materialId: string,
    @Body() body: SaveMaterialDto,
  ) {
    return this.service.updateMaterial(user.sub, courseId, materialId, body);
  }

  @Post('courses/:courseId/materials/:materialId/files')
  @UseInterceptors(FilesInterceptor('files', 10, uploadLimit(50)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Añadir archivos a un material existente' })
  addMaterialFiles(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('materialId') materialId: string,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
  ) {
    return this.service.addMaterialFiles(user.sub, courseId, materialId, files);
  }

  @Delete('courses/:courseId/materials/:materialId/files/:fileId')
  @ApiOperation({ summary: 'Eliminar un archivo de un material' })
  deleteMaterialFile(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('materialId') materialId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.service.deleteMaterialFile(user.sub, courseId, materialId, fileId);
  }

  @Delete('courses/:courseId/materials/:materialId')
  @ApiOperation({ summary: 'Eliminar material' })
  deleteMaterial(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Param('materialId') materialId: string,
  ) {
    return this.service.deleteMaterial(user.sub, courseId, materialId);
  }

  @Get('courses/:courseId/announcements')
  @ApiOperation({ summary: 'Comunicados publicados en este curso' })
  getCourseAnnouncements(@CurrentUser() user: JwtPayload, @Param('courseId') courseId: string) {
    return this.service.getCourseAnnouncements(user.sub, courseId);
  }

  @Post('courses/:courseId/announcements')
  @UseInterceptors(FilesInterceptor('files', 5, uploadLimit(20)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Publicar comunicado al curso (alumnos y padres), envío inmediato' })
  createCourseAnnouncement(
    @CurrentUser() user: JwtPayload,
    @Param('courseId') courseId: string,
    @Body() body: CreateCourseAnnouncementDto,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
  ) {
    return this.service.createCourseAnnouncement(user.sub, courseId, body, files);
  }

  // ── PROFILE ────────────────────────────────────────────────────────────────

  @Get('profile')
  @ApiOperation({ summary: 'Mi perfil de profesor' })
  getProfile(@CurrentUser() user: JwtPayload) {
    return this.service.getProfile(user.sub);
  }

  @Put('profile')
  @ApiOperation({ summary: 'Actualizar perfil' })
  updateProfile(@CurrentUser() user: JwtPayload, @Body() body: UpdateTeacherProfileDto) {
    return this.service.updateProfile(user.sub, body);
  }

  @Post('profile/photo')
  @UseInterceptors(FileInterceptor('photo', PHOTO_UPLOAD))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir foto de perfil' })
  uploadProfilePhoto(@CurrentUser() user: JwtPayload, @UploadedFile() file: Express.Multer.File) {
    return this.service.uploadProfilePhoto(user.sub, file);
  }
}
