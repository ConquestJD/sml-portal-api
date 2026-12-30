import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../files/r2.service';
import { FilesService } from '../files/files.service';
import {
  CreateAnnouncementDto,
  QueryAnnouncementsDto,
  UpdateAnnouncementDto,
} from './dto/create-announcement.dto';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { Prisma } from '@prisma/client';
import { audienceFor, readableBy } from './announcement-audience';

@Injectable()
export class AnnouncementsService {
  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  async findAll(query: QueryAnnouncementsDto, userId: string, userRole: string) {
    const { page = 1, pageSize = 20, type, priority, read, search } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

    const andParts: Prisma.AnnouncementWhereInput[] = [await audienceFor(this.prisma, userId, userRole)];

    if (type) andParts.push({ type });
    if (priority) andParts.push({ priority });
    if (search) {
      andParts.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { content: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    if (read === 'true') {
      andParts.push({ reads: { some: { userId } } });
    } else if (read === 'false') {
      andParts.push({ reads: { none: { userId } } });
    }

    const where: Prisma.AnnouncementWhereInput = { AND: andParts };

    const [announcements, total] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        skip,
        take,
        include: {
          author: { select: { firstName: true, lastName: true } },
          attachments: true,
          reads: { where: { userId }, select: { readAt: true } },
          teacherAssignment: {
            select: {
              id: true,
              course: { select: { name: true, grade: true, level: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.announcement.count({ where }),
    ]);

    const data = announcements.map((a) => ({
      ...a,
      isRead: a.reads.length > 0,
      readAt: a.reads[0]?.readAt ?? null,
    }));

    return { success: true, data, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async findOne(id: string, userId: string, userRole: string) {
    const announcement = await this.prisma.announcement.findFirst({
      where: { AND: [{ id }, await readableBy(this.prisma, userId, userRole)] },
      include: {
        author: { select: { firstName: true, lastName: true, avatarUrl: true } },
        attachments: true,
        reads: { where: { userId }, select: { readAt: true } },
        teacherAssignment: {
          select: {
            id: true,
            course: { select: { name: true, grade: true, level: true } },
          },
        },
      },
    });
    if (!announcement) throw new NotFoundException('Announcement not found');
    const { reads, ...rest } = announcement;
    const readRow = reads?.[0];
    return {
      ...rest,
      isRead: !!(readRow?.readAt),
      readAt: readRow?.readAt ?? null,
    };
  }

  async create(dto: CreateAnnouncementDto, authorId: string) {
    return this.prisma.announcement.create({
      data: {
        title: dto.title,
        content: dto.content,
        type: dto.type,
        priority: dto.priority,
        authorId,
        publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : new Date(),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        targetRoles: dto.targetRoles ?? ['STUDENT', 'PARENT', 'TEACHER', 'ADMIN'],
      },
      include: { author: { select: { firstName: true, lastName: true } } },
    });
  }

  async update(id: string, dto: UpdateAnnouncementDto, userId: string, userRole: string) {
    await this.assertCanMutate(id, userId, userRole);
    const data: Prisma.AnnouncementUpdateInput = {
      title: dto.title,
      content: dto.content,
      type: dto.type,
      priority: dto.priority,
    };
    // Destinatarios y fechas solo los cambia la administración.
    if (userRole === 'ADMIN') {
      data.targetRoles = dto.targetRoles;
      if (dto.publishedAt) data.publishedAt = new Date(dto.publishedAt);
      if (dto.expiresAt) data.expiresAt = new Date(dto.expiresAt);
    }
    return this.prisma.announcement.update({ where: { id }, data });
  }

  async remove(id: string, userId: string, userRole: string) {
    await this.assertCanMutate(id, userId, userRole);
    await this.prisma.announcement.delete({ where: { id } });
    return { message: 'Announcement deleted' };
  }

  async markRead(id: string, userId: string, userRole: string) {
    const a = await this.prisma.announcement.findFirst({
      where: { AND: [{ id }, await readableBy(this.prisma, userId, userRole)] },
      select: { id: true },
    });
    if (!a) throw new NotFoundException('Announcement not found');

    await this.prisma.announcementRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId } },
      create: { announcementId: id, userId },
      update: { readAt: new Date() },
    });
    return { message: 'Marked as read' };
  }

  async uploadAttachments(
    announcementId: string,
    files: Express.Multer.File[],
    uploaderId: string,
    userRole: string,
  ) {
    await this.assertCanMutate(announcementId, uploaderId, userRole);
    return this.filesService.uploadMany(files, `announcements/${announcementId}`, uploaderId, 'announcement', announcementId);
  }

  /** Admin: cualquier comunicado. Profesor: solo los que publicó en un curso suyo. */
  private async assertCanMutate(id: string, userId: string, userRole: string) {
    const a = await this.prisma.announcement.findUnique({
      where: { id },
      select: {
        id: true,
        authorId: true,
        teacherAssignmentId: true,
        teacherAssignment: { select: { teacher: { select: { userId: true } } } },
      },
    });
    if (!a) throw new NotFoundException('Announcement not found');
    if (userRole === 'ADMIN') return;
    if (userRole !== 'TEACHER') {
      throw new ForbiddenException('No autorizado para modificar este comunicado');
    }
    if (a.authorId !== userId) {
      throw new ForbiddenException('Solo puedes editar los comunicados que publicaste');
    }
    if (!a.teacherAssignmentId) {
      throw new ForbiddenException('No puedes modificar comunicados institucionales');
    }
    const ownerId = a.teacherAssignment?.teacher?.userId;
    if (ownerId && ownerId !== userId) {
      throw new ForbiddenException('No autorizado para modificar este comunicado');
    }
  }

  async downloadAttachment(
    announcementId: string,
    fileId: string,
    userId: string,
    userRole: string,
  ): Promise<string> {
    const file = await this.prisma.fileObject.findFirst({
      where: {
        id: fileId,
        announcement: { AND: [{ id: announcementId }, await readableBy(this.prisma, userId, userRole)] },
      },
    });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }
}
