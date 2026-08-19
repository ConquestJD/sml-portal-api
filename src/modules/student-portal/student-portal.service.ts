import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../files/files.service';
import { R2Service } from '../files/r2.service';
import { buildStudentVisibleAssignmentsWhere } from './student-course-access.helper';
import { buildPortalCourseUnitsView } from './portal-course-units.builder';

@Injectable()
export class StudentPortalService {
  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  private async getStudentByUserId(userId: string) {
    const student = await this.prisma.student.findUnique({ where: { userId } });
    if (!student) throw new NotFoundException('Student profile not found');
    return student;
  }

  private async getStudentPortalContext(userId: string) {
    const student = await this.getStudentByUserId(userId);
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { studentId: student.id, status: 'ACTIVE' },
      include: { section: true },
      orderBy: { enrolledAt: 'desc' },
    });
    const visibleWhere = buildStudentVisibleAssignmentsWhere(enrollment, student);
    return { student, enrollment, visibleWhere };
  }

  private async assertAssignmentAccess(
    userId: string,
    assignmentId: string,
  ): Promise<{ student: { id: string }; visibleWhere: Prisma.TeacherAssignmentWhereInput }> {
    const { student, visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) throw new ForbiddenException('Not enrolled');
    const ok = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      select: { id: true },
    });
    if (!ok) throw new NotFoundException('Course not found');
    return { student, visibleWhere };
  }

  async getActivity(userId: string, assignmentId?: string) {
    const { student, visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) return [];

    const assignments = await this.prisma.teacherAssignment.findMany({
      where: assignmentId ? { AND: [visibleWhere, { id: assignmentId }] } : visibleWhere,
      select: {
        id: true,
        course: { select: { name: true, grade: true, level: true } },
        teacher: { include: { user: { select: { firstName: true, lastName: true } } } },
      },
    });
    const ids = assignments.map((a) => a.id);
    if (!ids.length) return [];

    const ctx = new Map(
      assignments.map((a) => {
        const name = a.course?.name ?? 'Curso';
        const meta = [a.course?.grade, a.course?.level].filter(Boolean).join(' · ');
        const actor = `${a.teacher?.user?.firstName ?? ''} ${a.teacher?.user?.lastName ?? ''}`.trim() || 'Docente';
        return [a.id, { courseId: a.id, courseName: name, courseMeta: meta, actor }] as const;
      }),
    );

    const since = new Date();
    since.setDate(since.getDate() - 45);

    const [tasks, materials, announcements, exams, submissions, periodGrades, examScores] =
      await Promise.all([
        this.prisma.task.findMany({
          where: {
            teacherAssignmentId: { in: ids },
            createdAt: { gte: since },
            status: 'PUBLISHED',
          },
          select: { id: true, title: true, createdAt: true, teacherAssignmentId: true, maxScore: true },
          orderBy: { createdAt: 'desc' },
          take: 40,
        }),
        this.prisma.material.findMany({
          where: { teacherAssignmentId: { in: ids }, createdAt: { gte: since } },
          select: {
            id: true,
            title: true,
            createdAt: true,
            teacherAssignmentId: true,
            _count: { select: { files: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 40,
        }),
        this.prisma.announcement.findMany({
          where: { teacherAssignmentId: { in: ids }, createdAt: { gte: since } },
          select: {
            id: true,
            title: true,
            createdAt: true,
            publishedAt: true,
            teacherAssignmentId: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
        this.prisma.exam.findMany({
          where: { teacherAssignmentId: { in: ids }, createdAt: { gte: since } },
          select: {
            id: true,
            title: true,
            createdAt: true,
            examDate: true,
            maxScore: true,
            teacherAssignmentId: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
        this.prisma.submission.findMany({
          where: {
            studentId: student.id,
            status: 'GRADED',
            gradedAt: { gte: since },
            task: { teacherAssignmentId: { in: ids } },
          },
          include: {
            task: { select: { id: true, title: true, maxScore: true, teacherAssignmentId: true } },
          },
          orderBy: { gradedAt: 'desc' },
          take: 40,
        }),
        this.prisma.grade.findMany({
          where: {
            studentId: student.id,
            teacherAssignmentId: { in: ids },
            updatedAt: { gte: since },
          },
          include: { period: { select: { name: true } } },
          orderBy: { updatedAt: 'desc' },
          take: 30,
        }),
        this.prisma.examScore.findMany({
          where: {
            studentId: student.id,
            updatedAt: { gte: since },
            exam: { teacherAssignmentId: { in: ids } },
          },
          include: {
            exam: {
              select: { id: true, title: true, maxScore: true, teacherAssignmentId: true },
            },
          },
          orderBy: { updatedAt: 'desc' },
          take: 30,
        }),
      ]);

    type Item = {
      id: string;
      kind: 'task' | 'material' | 'announcement' | 'exam' | 'graded' | 'period-grade' | 'exam-grade';
      at: Date;
      actor: string;
      headline: string;
      detail?: string;
      courseId: string;
      courseName: string;
      courseMeta: string;
      taskId?: string;
      examId?: string;
      materialId?: string;
      announcementId?: string;
      score?: number | null;
      maxScore?: number;
    };

    const items: Item[] = [];
    const courseOf = (assignmentKey: string | null | undefined) =>
      ctx.get(assignmentKey ?? '') ?? {
        courseId: assignmentKey ?? '',
        courseName: 'Curso',
        courseMeta: '',
        actor: 'Docente',
      };

    for (const t of tasks) {
      const place = courseOf(t.teacherAssignmentId);
      items.push({
        id: `task-${t.id}`,
        kind: 'task',
        at: t.createdAt,
        actor: place.actor,
        headline: `${place.actor} publicó la tarea «${t.title}»`,
        ...place,
        taskId: t.id,
      });
    }

    for (const m of materials) {
      const place = courseOf(m.teacherAssignmentId);
      const title = m.title.replace(/^\u2060+/, '').trim() || 'Material';
      const n = m._count.files;
      items.push({
        id: `mat-${m.id}`,
        kind: 'material',
        at: m.createdAt,
        actor: place.actor,
        headline: `${place.actor} subió material «${title}»`,
        detail: n ? `${n} ${n === 1 ? 'archivo' : 'archivos'}` : undefined,
        ...place,
        materialId: m.id,
      });
    }

    for (const a of announcements) {
      const place = courseOf(a.teacherAssignmentId);
      items.push({
        id: `ann-${a.id}`,
        kind: 'announcement',
        at: a.publishedAt ?? a.createdAt,
        actor: place.actor,
        headline: `${place.actor} publicó el comunicado «${a.title}»`,
        ...place,
        announcementId: a.id,
      });
    }

    for (const e of exams) {
      const place = courseOf(e.teacherAssignmentId);
      items.push({
        id: `exam-${e.id}`,
        kind: 'exam',
        at: e.createdAt,
        actor: place.actor,
        headline: `${place.actor} programó el examen «${e.title}»`,
        ...place,
        examId: e.id,
        maxScore: e.maxScore,
      });
    }

    for (const s of submissions) {
      const place = courseOf(s.task.teacherAssignmentId);
      items.push({
        id: `grade-${s.id}`,
        kind: 'graded',
        at: s.gradedAt ?? s.updatedAt,
        actor: place.actor,
        headline: `Calificaron la tarea «${s.task.title}»`,
        detail: s.feedback?.trim() || undefined,
        ...place,
        taskId: s.task.id,
        score: s.score,
        maxScore: s.task.maxScore,
      });
    }

    for (const g of periodGrades) {
      const place = courseOf(g.teacherAssignmentId);
      const periodName = g.period?.name?.trim() || 'el período';
      items.push({
        id: `period-${g.id}`,
        kind: 'period-grade',
        at: g.updatedAt,
        actor: place.actor,
        headline: `Publicaron la nota de ${periodName}`,
        ...place,
        score: g.score,
        maxScore: 20,
      });
    }

    for (const row of examScores) {
      const place = courseOf(row.exam.teacherAssignmentId);
      items.push({
        id: `examgrade-${row.id}`,
        kind: 'exam-grade',
        at: row.updatedAt,
        actor: place.actor,
        headline: `Calificaron el examen «${row.exam.title}»`,
        detail: row.notes?.trim() || undefined,
        ...place,
        examId: row.exam.id,
        score: row.score,
        maxScore: row.exam.maxScore,
      });
    }

    items.sort((a, b) => b.at.getTime() - a.at.getTime());
    return items.slice(0, 80).map((item) => ({ ...item, at: item.at.toISOString() }));
  }

  // ── COURSES ───────────────────────────────────────────────────────────────

  async getCourses(userId: string, query: { search?: string; period?: string }) {
    const { visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) return [];

    const assignments = await this.prisma.teacherAssignment.findMany({
      where: visibleWhere,
      include: {
        course: { include: { units: true } },
        teacher: { include: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } } },
        section: { include: { academicYear: true } },
      },
    });
    return assignments;
  }

  async getCourse(userId: string, assignmentId: string) {
    const { visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) throw new ForbiddenException('Not enrolled');

    const assignment = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: assignmentId }, visibleWhere] },
      include: {
        course: true,
        teacher: { include: { user: true } },
        section: { include: { academicYear: true } },
      },
    });
    if (!assignment) throw new NotFoundException('Course not found');
    return assignment;
  }

  async getCourseUnits(userId: string, assignmentId: string) {
    await this.assertAssignmentAccess(userId, assignmentId);
    const assignment = await this.prisma.teacherAssignment.findUnique({
      where: { id: assignmentId },
      include: { course: { include: { units: { orderBy: { order: 'asc' } } } } },
    });
    if (!assignment) throw new NotFoundException('Course not found');

    const materials = await this.prisma.material.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: { files: true },
      orderBy: { createdAt: 'desc' },
    });

    return buildPortalCourseUnitsView(assignment.course.units, materials, assignmentId);
  }

  async getCourseMaterials(userId: string, assignmentId: string) {
    await this.assertAssignmentAccess(userId, assignmentId);
    const assignment = await this.prisma.teacherAssignment.findUnique({
      where: { id: assignmentId },
      select: {
        academicYearId: true,
        section: { select: { academicYearId: true } },
      },
    });
    if (!assignment) throw new NotFoundException('Course not found');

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

  async getCourseTasks(userId: string, assignmentId: string) {
    const { student } = await this.assertAssignmentAccess(userId, assignmentId);
    const tasks = await this.prisma.task.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: {
        attachments: true,
        submissions: { where: { studentId: student.id } },
      },
      orderBy: { dueDate: 'asc' },
    });
    return tasks.map((t) => ({ ...t, mySubmission: t.submissions[0] ?? null }));
  }

  async getCourseGrades(userId: string, assignmentId: string) {
    const { student } = await this.assertAssignmentAccess(userId, assignmentId);
    return this.prisma.grade.findMany({
      where: { teacherAssignmentId: assignmentId, studentId: student.id },
      include: { period: true },
      orderBy: { period: { order: 'asc' } },
    });
  }

  private mapStudentExam(
    exam: {
      id: string;
      title: string;
      examDate: Date;
      maxScore: number;
      periodId: string | null;
      period: { id: string; name: string; order: number } | null;
      scores: { score: number; notes: string | null }[];
      teacherAssignment?: { course?: { name?: string } | null } | null;
    },
  ) {
    const mine = exam.scores[0];
    return {
      id: exam.id,
      title: exam.title,
      examDate: exam.examDate,
      maxScore: exam.maxScore,
      periodId: exam.periodId,
      period: exam.period,
      score: mine?.score ?? null,
      notes: mine?.notes ?? null,
      course: exam.teacherAssignment?.course?.name
        ? { name: exam.teacherAssignment.course.name }
        : undefined,
    };
  }

  async getCourseExams(userId: string, assignmentId: string) {
    const { student } = await this.assertAssignmentAccess(userId, assignmentId);
    const exams = await this.prisma.exam.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: {
        period: { select: { id: true, name: true, order: true } },
        scores: { where: { studentId: student.id }, take: 1 },
      },
      orderBy: { examDate: 'desc' },
    });
    return exams.map((exam) => this.mapStudentExam(exam));
  }

  async getExams(userId: string) {
    const { student, visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) return [];
    const assignmentIds = await this.prisma.teacherAssignment
      .findMany({ where: visibleWhere, select: { id: true } })
      .then((rows) => rows.map((x) => x.id));
    if (!assignmentIds.length) return [];
    const exams = await this.prisma.exam.findMany({
      where: { teacherAssignmentId: { in: assignmentIds } },
      include: {
        period: { select: { id: true, name: true, order: true } },
        scores: { where: { studentId: student.id }, take: 1 },
        teacherAssignment: { include: { course: { select: { name: true } } } },
      },
      orderBy: { examDate: 'desc' },
    });
    return exams.map((exam) => this.mapStudentExam(exam));
  }

  /** `fileId` = id de `FileObject` ligado al material (el listado de unidades expone ese id). */
  async downloadCourseMaterial(userId: string, assignmentId: string, fileId: string): Promise<string> {
    await this.assertAssignmentAccess(userId, assignmentId);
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

  // ── TASKS ─────────────────────────────────────────────────────────────────

  async getTasks(userId: string, query: { status?: string; search?: string; courseId?: string }) {
    const { student, visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) return [];

    const assignmentIds = await this.prisma.teacherAssignment
      .findMany({ where: visibleWhere, select: { id: true } })
      .then((a) => a.map((x) => x.id));

    const where: any = {
      teacherAssignmentId: { in: assignmentIds },
    };
    if (query.courseId) where.teacherAssignmentId = query.courseId;
    if (query.search) where.title = { contains: query.search, mode: 'insensitive' };

    const tasks = await this.prisma.task.findMany({
      where,
      include: {
        attachments: true,
        submissions: { where: { studentId: student.id } },
        teacherAssignment: { include: { course: true } },
      },
      orderBy: { dueDate: 'asc' },
    });

    let result = tasks.map((t) => ({ ...t, mySubmission: t.submissions[0] ?? null }));

    if (query.status) {
      result = result.filter((t) => {
        const sub = t.mySubmission;
        if (query.status === 'PENDING') return !sub;
        if (query.status === 'SUBMITTED') return sub && sub.status === 'SUBMITTED';
        if (query.status === 'GRADED') return sub && sub.status === 'GRADED';
        return true;
      });
    }
    return result;
  }

  async getTask(userId: string, taskId: string) {
    const { student, visibleWhere } = await this.getStudentPortalContext(userId);
    if (!visibleWhere) throw new ForbiddenException('Not enrolled');

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        attachments: true,
        unit: true,
        teacherAssignment: {
          include: {
            course: true,
            teacher: { include: { user: { select: { firstName: true, lastName: true } } } },
          },
        },
        submissions: {
          where: { studentId: student.id },
          include: { attachments: true },
        },
      },
    });
    if (!task) throw new NotFoundException('Task not found');

    const ok = await this.prisma.teacherAssignment.findFirst({
      where: { AND: [{ id: task.teacherAssignmentId }, visibleWhere] },
      select: { id: true },
    });
    if (!ok) throw new NotFoundException('Task not found');

    return { ...task, mySubmission: task.submissions[0] ?? null };
  }

  async submitTask(userId: string, taskId: string, content: string | undefined, files?: Express.Multer.File[]) {
    const student = await this.getStudentByUserId(userId);
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, teacherAssignmentId: true, deliveryType: true, maxSubmissions: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertAssignmentAccess(userId, task.teacherAssignmentId);

    const maxSub = Math.max(1, Math.min(20, task.maxSubmissions ?? 1));

    const existing = await this.prisma.submission.findUnique({
      where: { taskId_studentId: { taskId, studentId: student.id } },
      select: { id: true, status: true, submitCount: true, submittedAt: true },
    });
    if (existing?.status === 'GRADED') {
      throw new BadRequestException('Esta tarea ya fue calificada y no admite nuevas entregas.');
    }

    const effectiveCount = !existing
      ? 0
      : existing.submitCount > 0
        ? existing.submitCount
        : existing.submittedAt
          ? 1
          : 0;

    if (existing && effectiveCount >= maxSub) {
      throw new BadRequestException(
        `Has alcanzado el máximo de entregas permitidas (${maxSub}) para esta tarea.`,
      );
    }

    const nextSubmitCount = effectiveCount + 1;

    const text = String(content ?? '').trim();
    const uploaded = (files ?? []).filter((f) => f?.buffer && f.buffer.length > 0 && (f.originalname ?? '').length > 0);
    const dt = task.deliveryType;

    if (dt === 'TEXTO' && !text) {
      throw new BadRequestException('Esta tarea requiere una respuesta por texto.');
    }
    if (dt === 'ARCHIVO' && uploaded.length === 0) {
      throw new BadRequestException('Esta tarea requiere al menos un archivo adjunto.');
    }
    if (dt === 'AMBOS' && (!text || uploaded.length === 0)) {
      throw new BadRequestException('Debes escribir tu respuesta y adjuntar al menos un archivo.');
    }
    if (dt === 'EN_CLASE' && !text && uploaded.length === 0) {
      throw new BadRequestException(
        'Esta tarea se evalúa en clase. Si quieres dejar algo en el portal, escribe un comentario o adjunta un archivo.',
      );
    }

    const payloadContent = text.length ? text : null;

    const submission = await this.prisma.submission.upsert({
      where: { taskId_studentId: { taskId, studentId: student.id } },
      create: {
        taskId,
        studentId: student.id,
        content: payloadContent,
        status: 'SUBMITTED',
        submittedAt: new Date(),
        submitCount: 1,
      },
      update: {
        content: payloadContent,
        status: 'SUBMITTED',
        submittedAt: new Date(),
        submitCount: nextSubmitCount,
      },
    });

    if (uploaded.length) {
      await this.filesService.uploadMany(
        uploaded,
        `submissions/${submission.id}`,
        userId,
        'submission',
        submission.id,
      );
    }
    return submission;
  }

  async downloadSubmissionAttachment(userId: string, taskId: string, fileId: string): Promise<string> {
    const student = await this.getStudentByUserId(userId);
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, teacherAssignmentId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertAssignmentAccess(userId, task.teacherAssignmentId);

    const file = await this.prisma.fileObject.findFirst({
      where: {
        id: fileId,
        submission: { taskId, studentId: student.id },
      },
    });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  async downloadTaskMaterial(userId: string, taskId: string, fileId: string): Promise<string> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, teacherAssignmentId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertAssignmentAccess(userId, task.teacherAssignmentId);

    const file = await this.prisma.fileObject.findFirst({ where: { id: fileId, taskId } });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  // ── GRADES & ATTENDANCE ───────────────────────────────────────────────────

  async getGrades(userId: string, query: { period?: string; courseId?: string }) {
    const student = await this.getStudentByUserId(userId);
    const where: any = { studentId: student.id };
    if (query.period) where.periodId = query.period;
    if (query.courseId) where.teacherAssignmentId = query.courseId;

    return this.prisma.grade.findMany({
      where,
      include: { period: true, teacherAssignment: { include: { course: true } } },
      orderBy: [{ period: { order: 'asc' } }],
    });
  }

  async exportGrades(userId: string, period?: string) {
    // TODO: Generate PDF/Excel with grades for the given period
    return { message: 'Export grades not yet implemented', period };
  }

  async getAttendance(userId: string, query: { month?: string; courseId?: string }) {
    const student = await this.getStudentByUserId(userId);
    const where: any = { studentId: student.id };
    if (query.courseId && String(query.courseId).trim() !== '' && String(query.courseId) !== 'todos') {
      where.teacherAssignmentId = query.courseId;
    }
    if (query.month && String(query.month).trim() !== '') {
      const [year, month] = query.month.split('-').map(Number);
      if (Number.isFinite(year) && Number.isFinite(month) && month >= 1 && month <= 12) {
        const start = new Date(year, month - 1, 1);
        const end = new Date(year, month, 0);
        end.setHours(23, 59, 59, 999);
        where.date = { gte: start, lte: end };
      }
    }

    const records = await this.prisma.attendance.findMany({
      where,
      include: { teacherAssignment: { include: { course: true } } },
      orderBy: [{ date: 'desc' }, { teacherAssignmentId: 'asc' }],
    });

    const summary: Record<string, number> = {};
    for (const r of records) {
      summary[r.status] = (summary[r.status] ?? 0) + 1;
    }

    return { records, summary };
  }

  // ── PROFILE ───────────────────────────────────────────────────────────────

  async getProfile(userId: string) {
    const student = await this.prisma.student.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, email: true, firstName: true, lastName: true, phone: true, avatarUrl: true, status: true } },
        enrollments: { where: { status: 'ACTIVE' }, include: { section: true, academicYear: true }, take: 1 },
      },
    });
    if (!student) throw new NotFoundException('Student not found');
    return student;
  }

  async uploadProfilePhoto(userId: string, file: Express.Multer.File) {
    const result = await this.r2.upload(file, `profiles/${userId}`);
    await this.prisma.user.update({ where: { id: userId }, data: { avatarUrl: result.url } });
    return { avatarUrl: result.url };
  }

  async getSettings(userId: string) {
    // TODO: Store user-specific settings (notifications, language, theme) in a dedicated table
    return { notifications: true, language: 'es', theme: 'light' };
  }

  async updateSettings(userId: string, settings: any) {
    // TODO: Persist settings
    return { ...settings, updatedAt: new Date() };
  }
}
