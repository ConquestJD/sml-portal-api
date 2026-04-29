import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../auth/redis.service';
import { buildStudentVisibleAssignmentsWhere } from '../student-portal/student-course-access.helper';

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

    const [activeCourses, pendingGradings, todayAttendance, recentAnnouncements] = await Promise.all([
      this.prisma.teacherAssignment.count({ where: { teacherId: teacher.id, isActive: true } }),
      this.prisma.submission.count({ where: { task: { teacherId: teacher.id }, status: 'SUBMITTED' } }),
      this.prisma.attendance.count({ where: { teacherId: teacher.id, date: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } }),
      this.prisma.announcement.findMany({
        where: { targetRoles: { has: 'TEACHER' } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    const data = {
      summary: { activeCourses, pendingGradings, todayAttendance },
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
    const cacheKey = `dashboard:parent:${userId}:${childId ?? 'all'}`;
    const cached = await this.redis.getJson(cacheKey);
    if (cached) return cached;

    const parent = await this.prisma.parent.findUnique({ where: { userId } });
    if (!parent) throw new NotFoundException('Parent not found');

    const childFilter = childId ? [childId] : (await this.prisma.studentParent.findMany({ where: { parentId: parent.id }, select: { studentId: true } })).map((s) => s.studentId);

    const [pendingPayments, childrenData] = await Promise.all([
      this.prisma.payment.count({ where: { parentId: parent.id, status: 'PENDING' } }),
      Promise.all(
        childFilter.map(async (sid) => {
          const student = await this.prisma.student.findUnique({
            where: { id: sid },
            include: { user: { select: { firstName: true, lastName: true } } },
          });
          const enrollment = await this.prisma.enrollment.findFirst({
            where: { studentId: sid, status: 'ACTIVE' },
          });
          const parentAssignmentIds = enrollment
            ? (
                await this.prisma.teacherAssignment.findMany({
                  where: { sectionId: enrollment.sectionId, isActive: true },
                  select: { id: true },
                })
              ).map((a) => a.id)
            : [];
          const pendingTasks =
            parentAssignmentIds.length === 0
              ? 0
              : await this.prisma.task.count({
                  where: {
                    teacherAssignmentId: { in: parentAssignmentIds },
                    submissions: { none: { studentId: sid } },
                    dueDate: { gte: new Date() },
                  },
                });
          const absentCount = await this.prisma.attendance.count({ where: { studentId: sid, status: 'ABSENT' } });
          return { student, pendingTasks, absentCount };
        }),
      ),
    ]);

    const data = { pendingPayments, children: childrenData };
    await this.redis.setJson(cacheKey, data, this.CACHE_TTL);
    return data;
  }
}
