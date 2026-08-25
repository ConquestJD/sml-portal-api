import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../files/r2.service';
import { FilesService } from '../files/files.service';
import {
  CreateAnnouncementDto,
  QueryAnnouncementsDto,
} from './dto/create-announcement.dto';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { Prisma } from '@prisma/client';
import { buildStudentVisibleAssignmentsWhere } from '../student-portal/student-course-access.helper';

@Injectable()
export class AnnouncementsService {
  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  /**
   * Mismas reglas que el portal alumno (`buildStudentVisibleAssignmentsWhere`):
   * matrícula + coincidencia de grado/nivel con el curso, no solo `sectionId` + filtro manual.
   */
  private async visibleAssignmentIdsForStudent(userId: string): Promise<string[]> {
    const student = await this.prisma.student.findUnique({
      where: { userId },
      include: {
        enrollments: {
          where: { status: 'ACTIVE' },
          take: 1,
          include: { section: true, academicYear: true },
        },
      },
    });
    if (!student) return [];

    const en = student.enrollments[0];
    const enrollmentForAccess = en
      ? {
          sectionId: en.sectionId,
          academicYearId: en.academicYearId,
          section: { grade: en.section.grade, level: en.section.level },
        }
      : null;

    const visibleWhere = buildStudentVisibleAssignmentsWhere(enrollmentForAccess, student);
    if (!visibleWhere) return [];

    const rows = await this.prisma.teacherAssignment.findMany({
      where: visibleWhere,
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  private async visibleAssignmentIdsForParent(userId: string): Promise<string[]> {
    const parent = await this.prisma.parent.findUnique({
      where: { userId },
      include: {
        children: {
          include: {
            student: { select: { id: true, grade: true, level: true } },
          },
        },
      },
    });
    if (!parent) return [];
    const ids = new Set<string>();
    for (const link of parent.children) {
      const s = link.student;
      const enrollment = await this.prisma.enrollment.findFirst({
        where: { studentId: s.id, status: 'ACTIVE' },
        include: { section: true },
        orderBy: { enrolledAt: 'desc' },
      });
      const visibleWhere = buildStudentVisibleAssignmentsWhere(enrollment, s);
      if (!visibleWhere) continue;
      const rows = await this.prisma.teacherAssignment.findMany({
        where: visibleWhere,
        select: { id: true },
      });
      rows.forEach((r) => ids.add(r.id));
    }
    return [...ids];
  }

  async findAll(query: QueryAnnouncementsDto, userId: string, userRole: string) {
    const { page = 1, pageSize = 20, type, priority, read, search } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));
    const now = new Date();

    const andParts: Prisma.AnnouncementWhereInput[] = [
      {
        OR: [{ publishedAt: null }, { publishedAt: { lte: now } }],
      },
      {
        OR: [{ expiresAt: null }, { expiresAt: { gte: now } }],
      },
    ];

    if (userRole === 'TEACHER') {
      andParts.push({
        OR: [{ targetRoles: { has: 'TEACHER' } }, { authorId: userId }],
      });
    } else {
      andParts.push({ targetRoles: { has: userRole } });
    }

    if (userRole === 'STUDENT') {
      const ids = await this.visibleAssignmentIdsForStudent(userId);
      andParts.push(
        ids.length > 0
          ? { OR: [{ teacherAssignmentId: null }, { teacherAssignmentId: { in: ids } }] }
          : { teacherAssignmentId: null },
      );
    } else if (userRole === 'PARENT') {
      const ids = await this.visibleAssignmentIdsForParent(userId);
      andParts.push(
        ids.length > 0
          ? { OR: [{ teacherAssignmentId: null }, { teacherAssignmentId: { in: ids } }] }
          : { teacherAssignmentId: null },
      );
    }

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

  async findOne(id: string, userId: string) {
    const announcement = await this.prisma.announcement.findUnique({
      where: { id },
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
        ...dto,
        authorId,
        publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : new Date(),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        targetRoles: dto.targetRoles ?? ['STUDENT', 'PARENT', 'TEACHER', 'ADMIN'],
      },
      include: { author: { select: { firstName: true, lastName: true } } },
    });
  }

  async update(id: string, dto: Partial<CreateAnnouncementDto>, userId: string, userRole: string) {
    await this.assertCanMutate(id, userId, userRole);
    const data =
      userRole === 'TEACHER'
        ? {
            title: dto.title,
            content: dto.content,
            type: dto.type,
            priority: dto.priority,
          }
        : {
            ...dto,
            publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : undefined,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
          };
    return this.prisma.announcement.update({ where: { id }, data });
  }

  async remove(id: string, userId: string, userRole: string) {
    await this.assertCanMutate(id, userId, userRole);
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

  async downloadAttachment(announcementId: string, fileId: string): Promise<string> {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, announcementId },
    });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }
}
