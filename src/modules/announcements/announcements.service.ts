import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../files/r2.service';
import { FilesService } from '../files/files.service';
import {
  CreateAnnouncementDto,
  QueryAnnouncementsDto,
} from './dto/create-announcement.dto';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';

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

    const where: any = {
      targetRoles: { has: userRole },
    };
    if (type) where.type = type;
    if (priority) where.priority = priority;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { content: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [announcements, total] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        skip,
        take,
        include: {
          author: { select: { firstName: true, lastName: true } },
          attachments: true,
          reads: { where: { userId }, select: { readAt: true } },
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

    // Apply read filter
    const filtered = read !== undefined ? data.filter((a) => a.isRead === (read === 'true')) : data;

    return { success: true, data: filtered, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async findOne(id: string) {
    const announcement = await this.prisma.announcement.findUnique({
      where: { id },
      include: {
        author: { select: { firstName: true, lastName: true, avatarUrl: true } },
        attachments: true,
      },
    });
    if (!announcement) throw new NotFoundException('Announcement not found');
    return announcement;
  }

  async create(dto: CreateAnnouncementDto, authorId: string) {
    return this.prisma.announcement.create({
      data: {
        ...dto,
        authorId,
        publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : new Date(),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        targetRoles: dto.targetRoles ?? ['STUDENT', 'PARENT', 'TEACHER', 'ADMIN'],
      },
      include: { author: { select: { firstName: true, lastName: true } } },
    });
  }

  async update(id: string, dto: Partial<CreateAnnouncementDto>) {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found');
    return this.prisma.announcement.update({
      where: { id },
      data: {
        ...dto,
        publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : undefined,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      },
    });
  }

  async remove(id: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found');
    await this.prisma.announcement.delete({ where: { id } });
    return { message: 'Announcement deleted' };
  }

  async markRead(id: string, userId: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found');

    await this.prisma.announcementRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId } },
      create: { announcementId: id, userId },
      update: { readAt: new Date() },
    });
    return { message: 'Marked as read' };
  }

  async uploadAttachments(announcementId: string, files: Express.Multer.File[], uploaderId: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id: announcementId } });
    if (!a) throw new NotFoundException('Announcement not found');
    return this.filesService.uploadMany(files, `announcements/${announcementId}`, uploaderId, 'announcement', announcementId);
  }

  async downloadAttachment(announcementId: string, fileId: string): Promise<string> {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, announcementId },
    });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }
}
