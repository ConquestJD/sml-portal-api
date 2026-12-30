import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../files/files.service';
import { R2Service } from '../files/r2.service';
import { FAMILY_TASK_STATUS, loadStudentCourseAccess } from '../student-portal/student-course-access.helper';
import { buildPortalCourseUnitsView } from '../student-portal/portal-course-units.builder';

@Injectable()
export class ParentPortalService {
  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  private async getParentByUserId(userId: string) {
    const parent = await this.prisma.parent.findUnique({ where: { userId } });
    if (!parent) throw new NotFoundException('Parent profile not found');
    return parent;
  }

  private async validateChildAccess(parentId: string, childId: string) {
    const link = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId: childId, parentId } },
      include: { student: true },
    });
    if (!link) throw new ForbiddenException('No access to this child');
    return link.student;
  }

  /**
   * Misma visibilidad de cursos/tareas que el portal del alumno (matrícula + grado/nivel/año).
   */
  private async getChildVisibleAssignmentsWhere(childId: string): Promise<Prisma.TeacherAssignmentWhereInput | null> {
    const student = await this.prisma.student.findUnique({
      where: { id: childId },
      select: { id: true, grade: true, level: true, status: true },
    });
    if (!student) return null;
    const { visibleWhere } = await loadStudentCourseAccess(this.prisma, student);
    return visibleWhere;
  }

  // ── CHILDREN ──────────────────────────────────────────────────────────────

  async getChildren(userId: string) {
    const parent = await this.getParentByUserId(userId);
    return this.prisma.studentParent.findMany({
      where: { parentId: parent.id },
      include: {
        student: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
            enrollments: { where: { status: 'ACTIVE' }, include: { section: true, academicYear: true }, take: 1 },
          },
        },
      },
    });
  }

  async getChild(userId: string, childId: string) {
    const parent = await this.getParentByUserId(userId);
    const student = await this.validateChildAccess(parent.id, childId);
    return this.prisma.student.findUnique({
      where: { id: childId },
      include: {
        user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true, phone: true } },
        enrollments: { where: { status: 'ACTIVE' }, include: { section: true, academicYear: true } },
      },
    });
  }

  async getChildCourses(userId: string, childId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) return [];

    return this.prisma.teacherAssignment.findMany({
      where: visibleWhere,
      include: {
        course: true,
        teacher: { include: { user: { select: { firstName: true, lastName: true } } } },
      },
    });
  }

  async getChildCourse(userId: string, childId: string, assignmentId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) throw new ForbiddenException('Not enrolled');

    return this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      include: {
        course: true,
        teacher: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true, phone: true, avatarUrl: true } },
          },
        },
        section: {
          select: {
            grade: true,
            level: true,
            academicYear: { select: { name: true } },
          },
        },
      },
    });
  }

  async getChildCourseUnits(userId: string, childId: string, assignmentId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) return [];

    const ok = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      select: { id: true },
    });
    if (!ok) return [];

    const assignment = await this.prisma.teacherAssignment.findUnique({
      where: { id: assignmentId },
      include: { course: { include: { units: { orderBy: { order: 'asc' } } } } },
    });
    if (!assignment) return [];

    const materials = await this.prisma.material.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: { files: true },
      orderBy: { createdAt: 'desc' },
    });

    return buildPortalCourseUnitsView(assignment.course.units, materials, assignmentId);
  }

  async getChildCourseMaterials(userId: string, childId: string, assignmentId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) return { periods: [], materials: [] };

    const assignment = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      select: {
        academicYearId: true,
        section: { select: { academicYearId: true } },
      },
    });
    if (!assignment) return { periods: [], materials: [] };

    const academicYearId = assignment.academicYearId ?? assignment.section?.academicYearId;
    const periods = academicYearId
      ? await this.prisma.period.findMany({
          where: { academicYearId },
          orderBy: { order: 'asc' },
          select: { id: true, name: true, order: true },
        })
      : [];

    const materials = await this.prisma.material.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: {
        files: true,
        period: { select: { id: true, name: true, order: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return { periods, materials };
  }

  async downloadChildCourseMaterial(
    userId: string,
    childId: string,
    assignmentId: string,
    fileId: string,
  ): Promise<string> {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) throw new ForbiddenException('Not enrolled');

    const ok = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      select: { id: true },
    });
    if (!ok) throw new NotFoundException('Course not found');

    const file = await this.prisma.fileObject.findFirst({
      where: {
        id: fileId,
        materialId: { not: null },
        material: { teacherAssignmentId: assignmentId },
      },
    });
    if (!file) throw new NotFoundException('Material file not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  async getChildCourseTasks(userId: string, childId: string, assignmentId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) return [];

    const ok = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      select: { id: true },
    });
    if (!ok) return [];

    const tasks = await this.prisma.task.findMany({
      where: { teacherAssignmentId: assignmentId, status: { in: FAMILY_TASK_STATUS } },
      include: { submissions: { where: { studentId: childId } } },
      orderBy: { dueDate: 'asc' },
    });
    return tasks.map((t) => ({ ...t, childSubmission: t.submissions[0] ?? null }));
  }

  async getChildTasks(userId: string, childId: string, query: { status?: string; search?: string }) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const visibleWhere = await this.getChildVisibleAssignmentsWhere(childId);
    if (!visibleWhere) return [];

    const assignmentIds = await this.prisma.teacherAssignment
      .findMany({ where: visibleWhere, select: { id: true } })
      .then((a) => a.map((x) => x.id));

    const where: any = {
      teacherAssignmentId: { in: assignmentIds },
      status: { in: FAMILY_TASK_STATUS },
    };
    if (query.search) where.title = { contains: query.search, mode: 'insensitive' };

    const tasks = await this.prisma.task.findMany({
      where,
      include: { submissions: { where: { studentId: childId } }, teacherAssignment: { include: { course: true } } },
      orderBy: { dueDate: 'asc' },
    });
    return tasks.map((t) => ({ ...t, childSubmission: t.submissions[0] ?? null }));
  }

  async getChildGrades(userId: string, childId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    return this.prisma.grade.findMany({
      where: { studentId: childId },
      include: { period: true, teacherAssignment: { include: { course: true } } },
      orderBy: [{ period: { order: 'asc' } }],
    });
  }

  async exportChildGrades(userId: string, childId: string) {
    // TODO: Generate PDF/Excel with child grades
    return { message: 'Export not yet implemented', childId };
  }

  async getChildAttendance(userId: string, childId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    return this.prisma.attendance.findMany({
      where: { studentId: childId },
      include: { teacherAssignment: { include: { course: true } } },
      orderBy: { date: 'desc' },
    });
  }

  // ── JUSTIFICATIONS ────────────────────────────────────────────────────────

  async getJustifications(userId: string, childId: string) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    return this.prisma.justification.findMany({
      where: { studentId: childId },
      include: { attachments: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createJustification(userId: string, childId: string, data: { reason: string; date: string }, files?: Express.Multer.File[]) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const justification = await this.prisma.justification.create({
      data: {
        studentId: childId,
        parentId: parent.id,
        reason: data.reason,
        date: new Date(data.date),
      },
    });

    if (files?.length) {
      await this.filesService.uploadMany(files, `justifications/${justification.id}`, userId, 'justification', justification.id);
    }

    return this.prisma.justification.findUnique({ where: { id: justification.id }, include: { attachments: true } });
  }

  // ── PAYMENTS ──────────────────────────────────────────────────────────────

  async getChildPayments(userId: string, childId: string, query: { status?: string; category?: string; search?: string }) {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const where: any = { studentId: childId };
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.search) where.description = { contains: query.search, mode: 'insensitive' };

    return this.prisma.payment.findMany({ where, orderBy: { dueDate: 'asc' } });
  }

  async getPaymentReceipt(userId: string, childId: string, paymentId: string): Promise<string> {
    const parent = await this.getParentByUserId(userId);
    await this.validateChildAccess(parent.id, childId);

    const payment = await this.prisma.payment.findFirst({ where: { id: paymentId, parentId: parent.id } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (!payment.receiptUrl) throw new NotFoundException('No receipt available');

    // If receiptUrl is a bucket key, get presigned URL
    if (!payment.receiptUrl.startsWith('http')) {
      return this.r2.getPresignedUrl(payment.receiptUrl);
    }
    return payment.receiptUrl;
  }
}
