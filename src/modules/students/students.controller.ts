import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Patch,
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
import { DocumentsPipe, uploadLimit } from '../files/uploads';
import { StudentsService } from './students.service';
import { CreateStudentDto, ImportStudentsDto, QueryStudentsDto, UpdateStudentDto } from './dto/create-student.dto';
import { AddParentToStudentDto } from './dto/add-parent.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { PaymentStatus } from '@prisma/client';
import { IsEnum, IsIn, IsNumber, IsOptional, IsString, Min, MinLength, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

class UpdateStudentAccountStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] })
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status: 'ACTIVE' | 'SUSPENDED';

  @ApiPropertyOptional({ description: 'Obligatorio al suspender' })
  @ValidateIf((o) => o.status === 'SUSPENDED')
  @IsString()
  @MinLength(3, { message: 'Indica el motivo de la suspensión.' })
  reason?: string;
}

class CreateStudentPaymentDto {
  @ApiProperty() @IsString() concept: string;
  @ApiProperty() @IsNumber() @Min(0.01) amount: number;
  @ApiPropertyOptional() @IsOptional() @IsString() dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paidAt?: string;
  @ApiPropertyOptional({ enum: PaymentStatus }) @IsOptional() @IsEnum(PaymentStatus) status?: PaymentStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentMethod?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() category?: string;
}

class UpdateStudentPaymentDto {
  @ApiProperty({ enum: PaymentStatus })
  @IsEnum(PaymentStatus)
  status: PaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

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
  update(@Param('id') id: string, @Body() dto: UpdateStudentDto) {
    return this.studentsService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar estudiante y su cuenta de la base de datos' })
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.studentsService.remove(id, user.sub);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Suspender o reactivar la cuenta del estudiante' })
  updateAccountStatus(@Param('id') id: string, @Body() dto: UpdateStudentAccountStatusDto) {
    return this.studentsService.updateAccountStatus(id, dto.status, dto.reason);
  }

  @Get(':id/payments')
  @ApiOperation({ summary: 'Pensiones y pagos del estudiante' })
  getPayments(@Param('id') id: string) {
    return this.studentsService.getPayments(id);
  }

  @Post(':id/payments')
  @ApiOperation({ summary: 'Registrar un pago adicional' })
  createPayment(@Param('id') id: string, @Body() dto: CreateStudentPaymentDto) {
    return this.studentsService.createPayment(id, dto);
  }

  @Patch(':id/payments/:paymentId')
  @ApiOperation({ summary: 'Actualizar estado de un pago' })
  updatePayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: UpdateStudentPaymentDto,
  ) {
    return this.studentsService.updatePayment(id, paymentId, dto);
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
  @UseInterceptors(FilesInterceptor('files', 10, uploadLimit(20)))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ description: 'Archivos a subir', schema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } } } } })
  @ApiOperation({ summary: 'Subir documentos del estudiante a R2' })
  uploadDocuments(
    @Param('id') id: string,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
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
  importBulk(@Body() body: ImportStudentsDto) {
    return this.studentsService.importBulk(body.records ?? []);
  }
}
