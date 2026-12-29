import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { Response } from 'express';
import { DocumentsPipe, uploadLimit } from '../files/uploads';
import { ParentPortalService } from './parent-portal.service';
import { CreateJustificationDto, QueryChildPaymentsDto, QueryChildTasksDto } from './dto/parent-portal.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Parent Portal')
@ApiBearerAuth('access-token')
@Roles(Role.PARENT)
@Controller('parent')
export class ParentPortalController {
  constructor(private readonly service: ParentPortalService) {}

  @Get('children')
  @ApiOperation({ summary: 'Mis hijos' })
  getChildren(@CurrentUser() user: JwtPayload) {
    return this.service.getChildren(user.sub);
  }

  @Get('children/:childId')
  @ApiOperation({ summary: 'Detalle de mi hijo' })
  getChild(@CurrentUser() user: JwtPayload, @Param('childId') childId: string) {
    return this.service.getChild(user.sub, childId);
  }

  @Get('children/:childId/courses')
  @ApiOperation({ summary: 'Cursos de mi hijo' })
  getChildCourses(@CurrentUser() user: JwtPayload, @Param('childId') childId: string) {
    return this.service.getChildCourses(user.sub, childId);
  }

  @Get('children/:childId/courses/:courseId')
  @ApiOperation({ summary: 'Detalle de curso de mi hijo' })
  getChildCourse(@CurrentUser() user: JwtPayload, @Param('childId') childId: string, @Param('courseId') courseId: string) {
    return this.service.getChildCourse(user.sub, childId, courseId);
  }

  @Get('children/:childId/courses/:courseId/units')
  @ApiOperation({ summary: 'Unidades del curso de mi hijo' })
  getChildCourseUnits(@CurrentUser() user: JwtPayload, @Param('childId') childId: string, @Param('courseId') courseId: string) {
    return this.service.getChildCourseUnits(user.sub, childId, courseId);
  }

  @Get('children/:childId/courses/:courseId/materials')
  @ApiOperation({ summary: 'Archivo del curso de mi hijo (bimestres y materiales)' })
  getChildCourseMaterials(
    @CurrentUser() user: JwtPayload,
    @Param('childId') childId: string,
    @Param('courseId') courseId: string,
  ) {
    return this.service.getChildCourseMaterials(user.sub, childId, courseId);
  }

  @Get('children/:childId/courses/:courseId/materials/:fileId/download')
  @ApiOperation({ summary: 'Descargar archivo de material del curso del hijo' })
  async downloadChildCourseMaterial(
    @CurrentUser() user: JwtPayload,
    @Param('childId') childId: string,
    @Param('courseId') courseId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.downloadChildCourseMaterial(user.sub, childId, courseId, fileId);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }

  @Get('children/:childId/courses/:courseId/tasks')
  @ApiOperation({ summary: 'Tareas del curso de mi hijo' })
  getChildCourseTasks(@CurrentUser() user: JwtPayload, @Param('childId') childId: string, @Param('courseId') courseId: string) {
    return this.service.getChildCourseTasks(user.sub, childId, courseId);
  }

  @Get('children/:childId/tasks')
  @ApiOperation({ summary: 'Todas las tareas de mi hijo' })
  getChildTasks(@CurrentUser() user: JwtPayload, @Param('childId') childId: string, @Query() query: QueryChildTasksDto) {
    return this.service.getChildTasks(user.sub, childId, query);
  }

  @Get('children/:childId/grades')
  @ApiOperation({ summary: 'Notas de mi hijo' })
  getChildGrades(@CurrentUser() user: JwtPayload, @Param('childId') childId: string) {
    return this.service.getChildGrades(user.sub, childId);
  }

  @Get('children/:childId/grades/export')
  @ApiOperation({ summary: 'Exportar notas de mi hijo' })
  exportChildGrades(@CurrentUser() user: JwtPayload, @Param('childId') childId: string) {
    return this.service.exportChildGrades(user.sub, childId);
  }

  @Get('children/:childId/attendance')
  @ApiOperation({ summary: 'Asistencia de mi hijo' })
  getChildAttendance(@CurrentUser() user: JwtPayload, @Param('childId') childId: string) {
    return this.service.getChildAttendance(user.sub, childId);
  }

  @Get('children/:childId/justifications')
  @ApiOperation({ summary: 'Justificaciones de mi hijo' })
  getJustifications(@CurrentUser() user: JwtPayload, @Param('childId') childId: string) {
    return this.service.getJustifications(user.sub, childId);
  }

  @Post('children/:childId/justifications')
  @UseInterceptors(FilesInterceptor('files', 3, uploadLimit(10)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Enviar justificación de inasistencia' })
  createJustification(
    @CurrentUser() user: JwtPayload,
    @Param('childId') childId: string,
    @Body() body: CreateJustificationDto,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
  ) {
    return this.service.createJustification(user.sub, childId, body, files);
  }

  @Get('children/:childId/payments')
  @ApiOperation({ summary: 'Pagos de mi hijo' })
  getChildPayments(@CurrentUser() user: JwtPayload, @Param('childId') childId: string, @Query() query: QueryChildPaymentsDto) {
    return this.service.getChildPayments(user.sub, childId, query);
  }

  @Get('children/:childId/payments/:paymentId/receipt')
  @ApiOperation({ summary: 'Obtener recibo de pago' })
  async getPaymentReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('childId') childId: string,
    @Param('paymentId') paymentId: string,
    @Res() res: Response,
  ) {
    const url = await this.service.getPaymentReceipt(user.sub, childId, paymentId);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }
}
