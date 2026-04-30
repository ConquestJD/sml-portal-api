import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../auth/redis.service';
import { buildStudentVisibleAssignmentsWhere } from '../student-portal/student-course-access.helper';
import { Prisma } from '@prisma/client';

@Injectable()
export class DashboardsService {
  private readonly CACHE_TTL = 60; // 60 seconds

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {}

  async getStudentDashboard(userId: string) {
    const cacheKey = `dashboard:student:${userId}`;
    const cached = await this.redis.getJson(cacheKey);
    if (cached) return cached;

    const student = await this.prisma.student.findUnique({
      where: { userId },
      include: {
        user: { select: { firstName: true, lastName: true } },
        enrollments: {
          where: { status: 'ACTIVE' },
          include: { section: true, academicYear: true },
          orderBy: { enrolledAt: 'desc' },
          take: 1,
        },
      },
    }) as any;
    if (!student) throw new NotFoundException('Student not found');

    const enrollment = student.enrollments[0] ?? null;
    const visibleWhere = buildStudentVisibleAssignmentsWhere(enrollment, student);
    const assignmentIds = visibleWhere
      ? await this.prisma.teacherAssignment
          .findMany({
            where: visibleWhere,
            select: { id: true },
          })
          .then((a) => a.map((x) => x.id))
      : [];

    const gradeStr = (enrollment?.section?.grade ?? student.grade ?? '').trim();
    const levelStr = (enrollment?.section?.level ?? student.level ?? '').trim();
    const gradeLabel = [gradeStr, levelStr].filter(Boolean).join(' · ') || null;

    const [pendingTasks, recentGrades, attendanceSummary, recentAnnouncements] = await Promise.all([
      this.prisma.task.count({
        where: {
          teacherAssignmentId: { in: assignmentIds },
          submissions: { none: { studentId: student.id } },
          dueDate: { gte: new Date() },
        },
      }),
      this.prisma.grade.findMany({
        where: { studentId: student.id },
        include: { period: true, teacherAssignment: { include: { course: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      this.prisma.attendance.groupBy({
        by: ['status'],
        where: { studentId: student.id },
        _count: { status: true },
      }),
      this.prisma.announcement.findMany({
        where: { targetRoles: { has: 'STUDENT' } },
        include: { reads: { where: { userId } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    const data = {
      student: {
        name: `${(student as any).user?.firstName ?? ''} ${(student as any).user?.lastName ?? ''}`.trim(),
        studentCode: student.studentCode,
        section: enrollment?.section?.name,
        grade: gradeStr || null,
        level: levelStr || null,
        gradeLabel,
        academicYear: enrollment?.academicYear?.name,
      },
      summary: {
        pendingTasks,
        totalCourses: assignmentIds.length,
        attendanceSummary: Object.fromEntries(attendanceSummary.map((a) => [a.status, a._count.status])),
      },
      recentGrades,
      recentAnnouncements: recentAnnouncements.map((a) => ({ ...a, isRead: a.reads.length > 0 })),
    };

    await this.redis.setJson(cacheKey, data, this.CACHE_TTL);
    return data;
  }

  async getTeacherDashboard(userId: string) {
    const cacheKey = `dashboard:teacher:${userId}`;
    const cached = await this.redis.getJson(cacheKey);
    if (cached) return cached;

    const teacher = await this.prisma.teacher.findUnique({ where: { userId } });
    if (!teacher) throw new NotFoundException('Teacher not found');

    const now = new Date();

    const [activeCourses, pendingToGrade, todayAttendance, recentAnnouncements, unreadComunicados] =
      await Promise.all([
        this.prisma.teacherAssignment.count({ where: { teacherId: teacher.id, isActive: true } }),
        this.prisma.submission.count({
          where: {
            task: { teacherId: teacher.id },
            status: { in: ['SUBMITTED', 'LATE'] },
          },
        }),
        this.prisma.attendance.count({
          where: { teacherId: teacher.id, date: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } },
        }),
        this.prisma.announcement.findMany({
          where: { targetRoles: { has: 'TEACHER' } },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
        this.prisma.announcement.count({
          where: {
            AND: [
              { OR: [{ publishedAt: null }, { publishedAt: { lte: now } }] },
              { OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] },
              { OR: [{ targetRoles: { has: 'TEACHER' } }, { authorId: userId }] },
              { reads: { none: { userId } } },
            ],
          },
        }),
      ]);

    const data = {
      summary: {
        totalCourses: activeCourses,
        totalStudents: 0,
        pendingGrading: pendingToGrade,
        attendancePending: todayAttendance,
        unreadComunicados,
      },
      recentAnnouncements,
    };

    await this.redis.setJson(cacheKey, data, this.CACHE_TTL);
    return data;
  }

  async getAdminDashboard() {
    const cacheKey = `dashboard:admin`;
    const cached = await this.redis.getJson(cacheKey);
    if (cached) return cached;

    const [
      totalStudents,
      totalTeachers,
      totalParents,
      activeEnrollments,
      pendingJustifications,
      pendingPayments,
      recentAnnouncements,
    ] = await Promise.all([
      this.prisma.student.count({ where: { status: 'ACTIVE' } }),
      this.prisma.teacher.count({ where: { status: 'ACTIVE' } }),
      this.prisma.parent.count(),
      this.prisma.enrollment.count({ where: { status: 'ACTIVE' } }),
      this.prisma.justification.count({ where: { status: 'PENDING' } }),
      this.prisma.payment.count({ where: { status: 'PENDING' } }),
      this.prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
    ]);

    const data = {
      summary: { totalStudents, totalTeachers, totalParents, activeEnrollments, pendingJustifications, pendingPayments },
      recentAnnouncements,
    };

    await this.redis.setJson(cacheKey, data, 120); // 2 min cache for admin
    return data;
  }

  async getParentDashboard(userId: string, childId?: string) {
    // v2: anuncios del hijo según su sección (assignmentIds), no solo visibleAssignmentIdsForParent
    const cacheKey = `dashboard:parent:v4:${userId}:${childId?.trim() || 'default'}`;
    const cached = await this.redis.getJson(cacheKey);
    if (cached) return cached;

    const parent = await this.prisma.parent.findUnique({ where: { userId } });
    if (!parent) throw new NotFoundException('Parent not found');

    let targetChildId = childId?.trim() || '';
    if (!targetChildId) {
      const firstLink = await this.prisma.studentParent.findFirst({
        where: { parentId: parent.id },
        select: { studentId: true },
        orderBy: { studentId: 'asc' },
      });
      targetChildId = firstLink?.studentId ?? '';
    }

    const emptyResponse = {
      pendingPayments: 0,
      child: null as null | Record<string, unknown>,
      summary: { pendingTasks: 0, unreadComunicados: 0 },
      attendance: {
        today: { status: null as string | null, label: '—', sessionCount: 0 },
        week: { present: 0, total: 0, percentage: 0 },
      },
      recentComunicados: [] as Array<{ id: string; title: string; publishedAt: Date | string | null; isRead: boolean }>,
      alerts: [] as Array<{ id: string; type: string; title: string; message: string; date: string }>,
    };

    if (!targetChildId) {
      await this.redis.setJson(cacheKey, emptyResponse, this.CACHE_TTL);
      return emptyResponse;
    }

    const link = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId: targetChildId, parentId: parent.id } },
      select: { studentId: true },
    });
    if (!link) throw new ForbiddenException('No access to this child');

    const student = await this.prisma.student.findUnique({
      where: { id: targetChildId },
      include: { user: { select: { firstName: true, lastName: true } } },
    });
    if (!student) throw new NotFoundException('Student not found');

    const enrollment = await this.prisma.enrollment.findFirst({
      where: { studentId: targetChildId, status: 'ACTIVE' },
      include: { section: true, academicYear: true },
      orderBy: { enrolledAt: 'desc' },
    });

    const visibleWhere = buildStudentVisibleAssignmentsWhere(enrollment, student);
    const assignmentIds =
      visibleWhere != null
        ? (await this.prisma.teacherAssignment.findMany({ where: visibleWhere, select: { id: true } })).map(
            (x) => x.id,
          )
        : [];

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const y = startOfToday.getFullYear();
    const m = startOfToday.getMonth();
    const day = startOfToday.getDate();
    const todayOnly = new Date(y, m, day);
    const weekEnd = new Date(y, m, day);
    const weekStart = new Date(y, m, day);
    weekStart.setDate(weekStart.getDate() - 6);

    const now = new Date();
    // Comunicados: globales (sin curso) + los vinculados a las asignaturas del aula del hijo seleccionado
    const annScope: Prisma.AnnouncementWhereInput =
      assignmentIds.length > 0
        ? { OR: [{ teacherAssignmentId: null }, { teacherAssignmentId: { in: assignmentIds } }] }
        : { teacherAssignmentId: null };
    const annBase: Prisma.AnnouncementWhereInput = {
      AND: [
        { OR: [{ publishedAt: null }, { publishedAt: { lte: now } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] },
        { targetRoles: { has: 'PARENT' } },
        annScope,
      ],
    };

    const [
      pendingPayments,
      pendingTasks,
      todayRows,
      weekRows,
      unreadComunicados,
      recentAnnouncements,
      pendingJustifications,
    ] = await Promise.all([
      this.prisma.payment.count({ where: { parentId: parent.id, status: 'PENDING' } }),
      assignmentIds.length === 0
        ? Promise.resolve(0)
        : this.prisma.task.count({
            where: {
              teacherAssignmentId: { in: assignmentIds },
              status: { in: ['PUBLISHED', 'CLOSED'] },
              submissions: { none: { studentId: targetChildId } },
            },
          }),
      this.prisma.attendance.findMany({
        where: { studentId: targetChildId, date: todayOnly },
        select: { status: true },
      }),
      this.prisma.attendance.findMany({
        where: { studentId: targetChildId, date: { gte: weekStart, lte: weekEnd } },
        select: { status: true },
      }),
      this.prisma.announcement.count({
        where: {
          AND: [
            ...(annBase.AND as Prisma.AnnouncementWhereInput[]),
            { reads: { none: { userId } } },
          ],
        },
      }),
      this.prisma.announcement.findMany({
        where: annBase,
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          publishedAt: true,
          reads: { where: { userId }, select: { readAt: true } },
        },
      }),
      this.prisma.justification.count({
        where: { studentId: targetChildId, status: 'PENDING' },
      }),
    ]);

    let todayLabel = 'Sin registro hoy';
    let todayStatus: string | null = null;
    if (todayRows.length > 0) {
      todayStatus = todayRows.some((r) => r.status === 'ABSENT')
        ? 'ABSENT'
        : todayRows.some((r) => r.status === 'LATE')
          ? 'LATE'
          : 'PRESENT';
      if (todayStatus === 'ABSENT') todayLabel = 'Con ausencias';
      else if (todayStatus === 'LATE') todayLabel = 'Con tardanza(s)';
      else todayLabel = 'Presente';
    }

    const weekTotal = weekRows.length;
    const weekAttended = weekRows.filter((r) => r.status !== 'ABSENT').length;
    const weekPct = weekTotal ? Math.round((weekAttended / weekTotal) * 100) : 0;

    const recentComunicados = recentAnnouncements.map((a) => ({
      id: a.id,
      title: a.title,
      publishedAt: a.publishedAt,
      isRead: a.reads.length > 0,
    }));

    const alerts: Array<{ id: string; type: string; title: string; message: string; date: string }> = [];
    if (pendingPayments > 0) {
      alerts.push({
        id: 'payments',
        type: 'pago',
        title: 'Pagos pendientes',
        message: `Tienes ${pendingPayments} pago(s) por atender.`,
        date: '',
      });
    }
    if (pendingJustifications > 0) {
      alerts.push({
        id: 'just',
        type: 'justificacion',
        title: 'Justificaciones en revisión',
        message: `${pendingJustifications} justificación(es) pendiente(s) de respuesta.`,
        date: '',
      });
    }
    if (pendingTasks >= 5) {
      alerts.push({
        id: 'tasks-many',
        type: 'tarea',
        title: 'Tareas acumuladas',
        message: `${pendingTasks} tareas sin entregar con fecha límite a partir de hoy.`,
        date: '',
      });
    }

    const childPayload = {
      id: student.id,
      name: `${student.user?.firstName ?? ''} ${student.user?.lastName ?? ''}`.trim(),
      studentCode: student.studentCode,
      section: enrollment?.section?.name ?? null,
      grade: enrollment?.section?.grade ?? null,
      academicYear: enrollment?.academicYear?.name ?? null,
    };

    const data = {
      pendingPayments,
      child: childPayload,
      summary: {
        pendingTasks,
        unreadComunicados,
      },
      attendance: {
        today: {
          status: todayStatus,
          label: todayLabel,
          sessionCount: todayRows.length,
        },
        week: {
          present: weekAttended,
          total: weekTotal,
          percentage: weekPct,
        },
      },
      recentComunicados,
      alerts,
    };

    await this.redis.setJson(cacheKey, data, this.CACHE_TTL);
    return data;
  }
}
