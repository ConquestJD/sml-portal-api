import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { Response } from 'express';
import { DocumentsPipe, uploadLimit } from '../files/uploads';
import { AnnouncementsService } from './announcements.service';
import {
  CreateAnnouncementDto,
  QueryAnnouncementsDto,
  UpdateAnnouncementDto,
} from './dto/create-announcement.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Announcements')
@ApiBearerAuth('access-token')
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar comunicados (filtros + paginación)' })
  findAll(@Query() query: QueryAnnouncementsDto, @CurrentUser() user: JwtPayload) {
    return this.announcementsService.findAll(query, user.sub, user.role);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener comunicado por ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.announcementsService.findOne(id, user.sub, user.role);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Crear comunicado (solo ADMIN)' })
  create(@Body() dto: CreateAnnouncementDto, @CurrentUser() user: JwtPayload) {
    return this.announcementsService.create(dto, user.sub);
  }

  @Put(':id')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Actualizar comunicado (admin, o profesor autor del de su curso)' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAnnouncementDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.announcementsService.update(id, dto, user.sub, user.role);
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.TEACHER)
  @ApiOperation({ summary: 'Eliminar comunicado (admin, o profesor autor del de su curso)' })
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.announcementsService.remove(id, user.sub, user.role);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Marcar comunicado como leído' })
  markRead(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.announcementsService.markRead(id, user.sub, user.role);
  }

  @Post(':id/attachments')
  @Roles(Role.ADMIN, Role.TEACHER)
  @UseInterceptors(FilesInterceptor('files', 5, uploadLimit(20)))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir adjuntos al comunicado' })
  uploadAttachments(
    @Param('id') id: string,
    @UploadedFiles(DocumentsPipe) files: Express.Multer.File[],
    @CurrentUser() user: JwtPayload,
  ) {
    return this.announcementsService.uploadAttachments(id, files, user.sub, user.role);
  }

  @Get(':id/attachments/:fileId/download')
  @ApiOperation({ summary: 'Descargar adjunto del comunicado (URL firmada)' })
  async downloadAttachment(
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
  ) {
    const url = await this.announcementsService.downloadAttachment(id, fileId, user.sub, user.role);
    return res.redirect(HttpStatus.TEMPORARY_REDIRECT, url);
  }
}
