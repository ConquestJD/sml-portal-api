import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../files/files.service';
import { R2Service } from '../files/r2.service';
import { STUDENT_FOR_TEACHER } from './student-for-teacher.select';
import { UpdateGradeDto } from './dto/update-grade.dto';
import {
  AttendanceRecordDto,
  CreateCourseAnnouncementDto,
  CreateExamDto,
  CreateTaskDto,
  GradeStudentSubmissionDto,
  GradeSubmissionDto,
  QuerySubmissionsDto,
  QueryTeacherCoursesDto,
  QueryTeacherTasksDto,
  SaveExamScoresDto,
  SaveGradeDto,
  SaveGradesBulkDto,
  SaveMaterialDto,
  UpdateExamDto,
  UpdateTaskDto,
  UpdateTeacherProfileDto,
} from './dto/teacher-portal.dto';
import { Prisma, TaskDeliveryType, AnnouncementType, AnnouncementPriority } from '@prisma/client';

@Injectable()
export class TeacherPortalService {
  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  private async getTeacherByUserId(userId: string) {
    const teacher = await this.prisma.teacher.findUnique({ where: { userId } });
    if (!teacher) throw new NotFoundException('Teacher profile not found');
    return teacher;
  }

  private async validateAssignment(teacherId: string, assignmentId: string) {
    const assignment = await this.prisma.teacherAssignment.findFirst({
      where: { id: assignmentId, teacherId, isActive: true },
      include: { course: true, section: true },
    });
    if (!assignment) throw new ForbiddenException('Assignment not found or access denied');
    return assignment;
  }

  /**
   * Alumnos de un curso: los del grado (y nivel) del curso o, si no lo indica, los de su sección.
   * Un curso sin ninguno de los dos datos se limita a los matriculados en la sección.
   */
  private courseStudentsWhere(assignment: {
    sectionId: string;
    course: { grade: string | null; level: string | null };
    section: { grade: string | null; level: string | null } | null;
  }): Prisma.StudentWhereInput {
    const grade = assignment.course.grade || assignment.section?.grade;
    const level = assignment.course.level || assignment.section?.level;
    if (!grade) {
      return {
        status: 'ACTIVE',
        enrollments: { some: { sectionId: assignment.sectionId, status: 'ACTIVE' } },
      };
    }
    return {
      status: 'ACTIVE',
      grade: { equals: grade, mode: 'insensitive' },
      ...(level ? { level: { equals: level, mode: 'insensitive' } } : {}),
    };
  }

  /** Notas, asistencia y exámenes solo para alumnos de este curso. */
  private async assertStudentsInCourse(
    assignment: Parameters<TeacherPortalService['courseStudentsWhere']>[0],
    studentIds: string[],
  ) {
    const ids = [...new Set(studentIds)];
    const found = await this.prisma.student.count({
      where: { AND: [{ id: { in: ids } }, this.courseStudentsWhere(assignment)] },
    });
    if (found !== ids.length) {
      throw new ForbiddenException('Hay estudiantes que no pertenecen a la nómina de este curso.');
    }
  }

  private assertTaskScore(score: number, maxScore: number) {
    if (score > maxScore) {
      throw new BadRequestException(`La nota debe estar entre 0 y ${maxScore}.`);
    }
  }

  private async optionalUnitId(courseId: string, raw: string | null | undefined): Promise<string | null> {
    const id = String(raw ?? '').trim();
    if (!id) return null;
    const unit = await this.prisma.unit.findFirst({ where: { id, courseId }, select: { id: true } });
    if (!unit) throw new BadRequestException('La unidad no pertenece a este curso.');
    return unit.id;
  }

  // ── COURSES ──────────────────────────────────────────────────────────────

  async getCourses(userId: string, query: QueryTeacherCoursesDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const where: any = { teacherId: teacher.id, isActive: true };
    if (query.search) {
      where.course = { name: { contains: query.search, mode: 'insensitive' } };
    }
    return this.prisma.teacherAssignment.findMany({
      where,
      include: {
        course: { include: { units: true } },
        section: true,
        _count: { select: { tasks: true, attendances: true } },
      },
    });
  }

  async getActivity(userId: string, assignmentId?: string) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignments = await this.prisma.teacherAssignment.findMany({
      where: {
        teacherId: teacher.id,
        isActive: true,
        ...(assignmentId ? { id: assignmentId } : {}),
      },
      select: {
        id: true,
        course: { select: { name: true, grade: true, level: true } },
      },
    });
    const ids = assignments.map((a) => a.id);
    if (!ids.length) return [];

    const ctx = new Map(
      assignments.map((a) => {
        const name = a.course?.name ?? 'Curso';
        const meta = [a.course?.grade, a.course?.level].filter(Boolean).join(' · ');
        return [a.id, { courseId: a.id, courseName: name, courseMeta: meta }] as const;
      }),
    );

    const since = new Date();
    since.setDate(since.getDate() - 45);

    const [submissions, tasks, materials, announcements, exams] = await Promise.all([
      this.prisma.submission.findMany({
        where: {
          task: { teacherAssignmentId: { in: ids } },
          OR: [{ submittedAt: { gte: since } }, { gradedAt: { gte: since } }],
        },
        include: {
          student: { include: { user: { select: { firstName: true, lastName: true } } } },
          task: { select: { id: true, title: true, teacherAssignmentId: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 80,
      }),
      this.prisma.task.findMany({
        where: { teacherAssignmentId: { in: ids }, createdAt: { gte: since } },
        select: { id: true, title: true, createdAt: true, teacherAssignmentId: true },
        orderBy: { createdAt: 'desc' },
        take: 30,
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
        take: 30,
      }),
      this.prisma.announcement.findMany({
        where: { teacherAssignmentId: { in: ids }, createdAt: { gte: since } },
        select: { id: true, title: true, createdAt: true, publishedAt: true, teacherAssignmentId: true },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.exam.findMany({
        where: { teacherAssignmentId: { in: ids }, createdAt: { gte: since } },
        select: { id: true, title: true, createdAt: true, examDate: true, teacherAssignmentId: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    type Item = {
      id: string;
      kind: 'submission' | 'late' | 'graded' | 'task' | 'material' | 'announcement' | 'exam';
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
      studentId?: string;
    };

    const items: Item[] = [];
    const courseOf = (assignmentKey: string | null | undefined) =>
      ctx.get(assignmentKey ?? '') ?? { courseId: assignmentKey ?? '', courseName: 'Curso', courseMeta: '' };

    for (const s of submissions) {
      const studentName = `${s.student.user.firstName} ${s.student.user.lastName}`.trim();
      const place = courseOf(s.task.teacherAssignmentId);
      if (s.submittedAt && s.submittedAt >= since) {
        const late = s.status === 'LATE';
        items.push({
          id: `sub-${s.id}`,
          kind: late ? 'late' : 'submission',
          at: s.submittedAt,
          actor: studentName,
          headline: late
            ? `${studentName} entregó tarde «${s.task.title}»`
            : `${studentName} entregó «${s.task.title}»`,
          detail: late ? 'Entrega fuera de plazo' : 'Nueva entrega',
          ...place,
          taskId: s.task.id,
          studentId: s.studentId,
        });
      }
      if (s.gradedAt && s.gradedAt >= since && s.status === 'GRADED') {
        items.push({
          id: `grade-${s.id}`,
          kind: 'graded',
          at: s.gradedAt,
          actor: studentName,
          headline: `Calificaste a ${studentName} en «${s.task.title}»`,
          detail: s.score != null ? `Nota ${s.score}` : undefined,
          ...place,
          taskId: s.task.id,
          studentId: s.studentId,
        });
      }
    }

    for (const t of tasks) {
      const place = courseOf(t.teacherAssignmentId);
      items.push({
        id: `task-${t.id}`,
        kind: 'task',
        at: t.createdAt,
        actor: 'Tú',
        headline: `Publicaste la tarea «${t.title}»`,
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
        actor: 'Tú',
        headline: `Subiste material «${title}»`,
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
        actor: 'Tú',
        headline: `Publicaste el comunicado «${a.title}»`,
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
        actor: 'Tú',
        headline: `Programaste el examen «${e.title}»`,
        ...place,
        examId: e.id,
      });
    }

    items.sort((a, b) => b.at.getTime() - a.at.getTime());
    return items.slice(0, 80).map((item) => ({ ...item, at: item.at.toISOString() }));
  }

  async getCourse(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    return this.validateAssignment(teacher.id, assignmentId);
  }

  async getCoursePeriods(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);
    const academicYearId = assignment.academicYearId ?? assignment.section?.academicYearId;
    if (!academicYearId) return [];
    return this.prisma.period.findMany({
      where: { academicYearId },
      orderBy: { order: 'asc' },
      select: { id: true, name: true, order: true, startDate: true, endDate: true },
    });
  }

  async getCourseStudents(
    userId: string,
    assignmentId: string,
    filters: { search?: string; grade?: string; level?: string } = {},
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    // The criterion for "students of this course" is grade (and optional level)
    // alignment between the course and the student profile (matching admin's
    // student listing model). Section-based enrollment is used elsewhere (e.g.
    // attendance, grades) but is not the source of truth for visibility here.
    // Los filtros se suman al alcance del curso: pueden reducirlo, nunca cambiarlo.
    const and: Prisma.StudentWhereInput[] = [this.courseStudentsWhere(assignment)];
    if (filters.grade) and.push({ grade: { equals: filters.grade, mode: 'insensitive' } });
    if (filters.level) and.push({ level: { equals: filters.level, mode: 'insensitive' } });
    if (filters.search) {
      and.push({
        user: {
          OR: [
            { firstName: { contains: filters.search, mode: 'insensitive' } },
            { lastName: { contains: filters.search, mode: 'insensitive' } },
          ],
        },
      });
    }

    return this.prisma.student.findMany({
      where: { AND: and },
      select: STUDENT_FOR_TEACHER,
      orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
    });
  }

  async getCourseStudent(userId: string, assignmentId: string, studentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const student = await this.prisma.student.findFirst({
      where: { AND: [{ id: studentId }, this.courseStudentsWhere(assignment)] },
      select: {
        ...STUDENT_FOR_TEACHER,
        parentLinks: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            isPrimary: true,
            parent: {
              select: {
                relationship: true,
                user: {
                  select: { firstName: true, lastName: true, email: true, phone: true },
                },
              },
            },
          },
        },
      },
    });
    if (!student) throw new NotFoundException('Student not in this course');

    const attendanceRows = await this.prisma.attendance.findMany({
      where: { teacherAssignmentId: assignmentId, studentId: student.id },
    });

    let present = 0;
    let absent = 0;
    let late = 0;
    let justified = 0;
    for (const r of attendanceRows) {
      if (r.status === 'PRESENT') present++;
      else if (r.status === 'ABSENT') absent++;
      else if (r.status === 'LATE') late++;
      else if (r.status === 'JUSTIFIED') justified++;
    }
    const totalSessions = attendanceRows.length;
    /** Días registrados en los que el alumno asistió (presente, tarde o justificado). */
    const attended = present + late + justified;
    const percentage =
      totalSessions > 0 ? Math.round((attended / totalSessions) * 1000) / 10 : null;

    return {
      ...student,
      attendanceSummary: {
        totalSessions,
        present,
        absent,
        late,
        justified,
        percentage,
      },
    };
  }

  // ── TASKS ─────────────────────────────────────────────────────────────────

  async getTasks(userId: string, assignmentId: string, query: QueryTeacherTasksDto) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const where: any = { teacherAssignmentId: assignmentId };
    if (query.status) where.status = query.status;
    if (query.search) where.title = { contains: query.search, mode: 'insensitive' };

    const list = await this.prisma.task.findMany({
      where,
      include: {
        attachments: true,
        unit: true,
        _count: { select: { submissions: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const ids = list.map((t) => t.id);
    let gradedByTask = new Map<string, number>();
    if (ids.length) {
      const grouped = await this.prisma.submission.groupBy({
        by: ['taskId'],
        where: { taskId: { in: ids }, status: 'GRADED' },
        _count: { _all: true },
      });
      gradedByTask = new Map(grouped.map((g) => [g.taskId, g._count._all]));
    }
    return list.map((t) => this.mapTaskForApi(t, { gradedCountOverride: gradedByTask.get(t.id) ?? 0 }));
  }

  async getTask(userId: string, assignmentId: string, taskId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({
      where: { id: taskId, teacherAssignmentId: assignmentId },
      include: { attachments: true, unit: true, submissions: { include: { student: { select: STUDENT_FOR_TEACHER } } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    return this.mapTaskForApi(task);
  }

  async createTask(
    userId: string,
    assignmentId: string,
    dto: CreateTaskDto,
    files?: Express.Multer.File[],
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.create({
      data: {
        title: dto.title,
        description: dto.description?.trim() ? dto.description : undefined,
        status: dto.status ?? 'PUBLISHED',
        unitId: await this.optionalUnitId(assignment.courseId, dto.unitId),
        deliveryType: this.parseTaskDelivery(dto.deliveryType),
        maxScore: dto.maxScore ?? 20,
        maxSubmissions: this.parseMaxSubmissions(dto.maxSubmissions),
        teacherAssignmentId: assignmentId,
        teacherId: teacher.id,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      },
    });

    if (files?.length) {
      const toUpload = files.filter(
        (f) => f?.buffer && f.buffer.length > 0 && (f.originalname ?? '').length > 0,
      );
      if (toUpload.length) {
        await this.filesService.uploadMany(toUpload, `tasks/${task.id}`, userId, 'task', task.id);
      }
    }

    return this.mapTaskForApi(task);
  }

  async updateTask(userId: string, assignmentId: string, taskId: string, dto: UpdateTaskDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const existing = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!existing) throw new NotFoundException('Task not found');

    const payload: Prisma.TaskUncheckedUpdateInput = {
      title: dto.title,
      status: dto.status ?? undefined,
      maxScore: dto.maxScore ?? undefined,
    };
    if (dto.description !== undefined) payload.description = dto.description?.trim() ? dto.description : null;
    if (dto.unitId !== undefined) payload.unitId = await this.optionalUnitId(assignment.courseId, dto.unitId);
    if (dto.deliveryType !== undefined) payload.deliveryType = this.parseTaskDelivery(dto.deliveryType);
    if (dto.dueDate) payload.dueDate = new Date(dto.dueDate);
    if (dto.maxSubmissions != null) payload.maxSubmissions = this.parseMaxSubmissions(dto.maxSubmissions);

    const task = await this.prisma.task.update({
      where: { id: taskId },
      data: payload,
    });
    return this.mapTaskForApi(task);
  }

  async deleteTask(userId: string, assignmentId: string, taskId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!task) throw new NotFoundException('Task not found');

    await this.prisma.task.delete({ where: { id: taskId } });
    return { message: 'Task deleted' };
  }

  // ── SUBMISSIONS ───────────────────────────────────────────────────────────

  async getSubmissions(userId: string, assignmentId: string, taskId: string, query: QuerySubmissionsDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!task) throw new NotFoundException('Task not found');

    const students = await this.getCourseStudents(userId, assignmentId, {
      search: query.search,
      grade: assignment.course.grade ?? undefined,
      level: assignment.course.level ?? undefined,
    });

    const subs = await this.prisma.submission.findMany({
      where: { taskId },
      include: {
        student: { select: STUDENT_FOR_TEACHER },
        attachments: true,
      },
    });
    const byStudentId = new Map(subs.map((s) => [s.studentId, s]));

    const rows = students.map((st) => {
      const sub = byStudentId.get(st.id);
      if (sub) return sub;
      return {
        id: null as string | null,
        taskId,
        studentId: st.id,
        status: 'PENDING' as const,
        content: null as string | null,
        score: null as number | null,
        feedback: null as string | null,
        submittedAt: null as Date | null,
        gradedAt: null as Date | null,
        student: {
          id: st.id,
          studentCode: st.studentCode,
          user: st.user,
        },
        attachments: [] as [],
      };
    });

    return rows.sort((a, b) => {
      const ln = (x: (typeof rows)[0]) => x.student.user.lastName?.toLowerCase() ?? '';
      const fn = (x: (typeof rows)[0]) => x.student.user.firstName?.toLowerCase() ?? '';
      const c = ln(a).localeCompare(ln(b));
      return c !== 0 ? c : fn(a).localeCompare(fn(b));
    });
  }

  async gradeSubmission(userId: string, assignmentId: string, taskId: string, submissionId: string, data: GradeSubmissionDto) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!task) throw new NotFoundException('Task not found');

    this.assertTaskScore(data.score, task.maxScore);

    const submission = await this.prisma.submission.findFirst({ where: { id: submissionId, taskId } });
    if (!submission) throw new NotFoundException('Submission not found');

    if (task.deliveryType !== 'EN_CLASE' && !submission.submittedAt) {
      throw new BadRequestException(
        'El estudiante debe entregar la tarea en el portal antes de poder calificarla.',
      );
    }

    return this.prisma.submission.update({
      where: { id: submissionId },
      data: { score: data.score, feedback: data.feedback, status: 'GRADED', gradedAt: new Date() },
      include: {
        student: { select: STUDENT_FOR_TEACHER },
        attachments: true,
      },
    });
  }

  /**
   * Califica por estudiante: crea la fila de entrega si la tarea es EN_CLASE y aún no existe;
   * para el resto de tipos exige una entrega con `submittedAt` (salvo actualizar nota ya creada).
   */
  async gradeStudentSubmission(
    userId: string,
    assignmentId: string,
    taskId: string,
    data: GradeStudentSubmissionDto,
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!task) throw new NotFoundException('Task not found');

    this.assertTaskScore(data.score, task.maxScore);
    await this.assertStudentsInCourse(assignment, [data.studentId]);

    const existing = await this.prisma.submission.findUnique({
      where: { taskId_studentId: { taskId, studentId: data.studentId } },
    });

    const inClass = task.deliveryType === 'EN_CLASE';

    if (!inClass) {
      if (!existing?.submittedAt) {
        throw new BadRequestException(
          'El estudiante debe entregar la tarea en el portal antes de poder calificarla.',
        );
      }
    }

    const include = {
      student: { select: STUDENT_FOR_TEACHER },
      attachments: true,
    };

    if (existing) {
      return this.prisma.submission.update({
        where: { id: existing.id },
        data: {
          score: data.score,
          feedback: data.feedback ?? null,
          status: 'GRADED',
          gradedAt: new Date(),
        },
        include,
      });
    }

    if (!inClass) {
      throw new BadRequestException('No hay entrega registrada para este estudiante.');
    }

    return this.prisma.submission.create({
      data: {
        taskId,
        studentId: data.studentId,
        score: data.score,
        feedback: data.feedback ?? null,
        status: 'GRADED',
        gradedAt: new Date(),
      },
      include,
    });
  }

  /**
   * Quita la calificación (nota y comentario) y conserva la entrega con sus archivos. En una tarea
   * EN_CLASE la fila puede existir solo por la nota: entonces se borra, para que la tarea vuelva a
   * constar como pendiente. Devuelve la fila tal como queda en el listado de entregas.
   */
  async deleteSubmissionGrade(userId: string, assignmentId: string, taskId: string, submissionId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!task) throw new NotFoundException('Task not found');

    const include = {
      student: { select: STUDENT_FOR_TEACHER },
      attachments: true,
    };
    const submission = await this.prisma.submission.findFirst({ where: { id: submissionId, taskId }, include });
    if (!submission) throw new NotFoundException('Submission not found');
    if (submission.status !== 'GRADED' && submission.score === null) {
      throw new NotFoundException('Esta entrega no tiene nota.');
    }

    const ungraded = { score: null, feedback: null, gradedAt: null };
    const delivered =
      submission.submittedAt !== null ||
      submission.submitCount > 0 ||
      Boolean(submission.content) ||
      submission.attachments.length > 0;
    if (!delivered) {
      await this.prisma.submission.delete({ where: { id: submissionId } });
      return { ...submission, ...ungraded, id: null as string | null, status: 'PENDING' as const };
    }

    return this.prisma.submission.update({
      where: { id: submissionId },
      data: { ...ungraded, status: 'SUBMITTED' },
      include,
    });
  }

  /**
   * Presigned URL para que el docente descargue un adjunto de entrega
   * (misma lógica que el portal del estudiante).
   */
  async downloadSubmissionAttachmentForTeacher(
    userId: string,
    assignmentId: string,
    taskId: string,
    submissionId: string,
    fileId: string,
  ): Promise<string> {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({
      where: { id: taskId, teacherAssignmentId: assignmentId },
    });
    if (!task) throw new NotFoundException('Task not found');

    const file = await this.prisma.fileObject.findFirst({
      where: {
        id: fileId,
        submissionId,
        submission: {
          taskId,
          task: { teacherAssignmentId: assignmentId },
        },
      },
    });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  /** Variante sin submissionId en la URL: el archivo debe pertenecer a una entrega de esta tarea. */
  async downloadSubmissionAttachmentForTeacherByTaskFile(
    userId: string,
    assignmentId: string,
    taskId: string,
    fileId: string,
  ): Promise<string> {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({
      where: { id: taskId, teacherAssignmentId: assignmentId },
    });
    if (!task) throw new NotFoundException('Task not found');

    const file = await this.prisma.fileObject.findFirst({
      where: {
        id: fileId,
        submission: {
          taskId,
          task: { teacherAssignmentId: assignmentId },
        },
      },
    });
    if (!file) throw new NotFoundException('File not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  // ── ATTENDANCE ────────────────────────────────────────────────────────────

  async getAttendance(userId: string, assignmentId: string, date?: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const where: any = { teacherAssignmentId: assignmentId };
    if (date) where.date = new Date(date);

    return this.prisma.attendance.findMany({
      where,
      include: { student: { select: STUDENT_FOR_TEACHER } },
      orderBy: [{ date: 'desc' }, { student: { user: { lastName: 'asc' } } }],
    });
  }

  async saveAttendance(userId: string, assignmentId: string, records: AttendanceRecordDto[]) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);
    await this.assertStudentsInCourse(assignment, records.map((r) => r.studentId));

    const results = await Promise.all(
      records.map((r) =>
        this.prisma.attendance.upsert({
          where: { teacherAssignmentId_studentId_date: { teacherAssignmentId: assignmentId, studentId: r.studentId, date: new Date(r.date) } },
          create: { teacherAssignmentId: assignmentId, teacherId: teacher.id, studentId: r.studentId, date: new Date(r.date), status: r.status, notes: r.notes },
          update: { status: r.status, notes: r.notes },
        }),
      ),
    );
    return results;
  }

  async getAttendanceHistory(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    return this.prisma.attendance.groupBy({
      by: ['date', 'status'],
      where: { teacherAssignmentId: assignmentId },
      _count: { status: true },
      orderBy: { date: 'desc' },
    });
  }

  // ── GRADES ────────────────────────────────────────────────────────────────

  async getGrades(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    return this.prisma.grade.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: {
        student: { select: STUDENT_FOR_TEACHER },
        period: true,
      },
      orderBy: [{ period: { order: 'asc' } }, { student: { user: { lastName: 'asc' } } }],
    });
  }

  async saveGrade(userId: string, assignmentId: string, data: SaveGradeDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);
    await this.assertPeriodInAssignment(assignment, data.periodId);
    await this.assertStudentsInCourse(assignment, [data.studentId]);

    return this.prisma.grade.upsert({
      where: { teacherAssignmentId_studentId_periodId: { teacherAssignmentId: assignmentId, studentId: data.studentId, periodId: data.periodId } },
      create: { teacherAssignmentId: assignmentId, studentId: data.studentId, periodId: data.periodId, score: data.score, notes: data.notes },
      update: { score: data.score, notes: data.notes },
    });
  }

  async updateGrade(userId: string, assignmentId: string, gradeId: string, dto: UpdateGradeDto) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const grade = await this.prisma.grade.findFirst({ where: { id: gradeId, teacherAssignmentId: assignmentId } });
    if (!grade) throw new NotFoundException('Grade not found');

    // Campo a campo: pasar el cuerpo tal cual permitiría escribir en tablas relacionadas.
    return this.prisma.grade.update({
      where: { id: gradeId },
      data: { score: dto.score, notes: dto.notes },
    });
  }

  async deleteGrade(userId: string, assignmentId: string, gradeId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const grade = await this.prisma.grade.findFirst({ where: { id: gradeId, teacherAssignmentId: assignmentId } });
    if (!grade) throw new NotFoundException('Grade not found');

    await this.prisma.grade.delete({ where: { id: gradeId } });
    return { deleted: true };
  }

  async saveGradesBulk(
    userId: string,
    assignmentId: string,
    data: SaveGradesBulkDto,
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);
    const { periodId, records } = data;
    await this.assertPeriodInAssignment(assignment, periodId);
    await this.assertStudentsInCourse(assignment, records.map((r) => r.studentId));

    await this.prisma.$transaction(
      records.map(({ studentId, notes, ...row }) => {
        const score = this.parseVigesimal(row.score, 20);
        return this.prisma.grade.upsert({
          where: {
            teacherAssignmentId_studentId_periodId: {
              teacherAssignmentId: assignmentId,
              studentId,
              periodId,
            },
          },
          create: {
            teacherAssignmentId: assignmentId,
            studentId,
            periodId,
            score,
            notes,
          },
          update: { score, notes },
        });
      }),
    );

    return this.getGrades(userId, assignmentId);
  }

  // ── EXAMS ─────────────────────────────────────────────────────────────────

  async getExams(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const exams = await this.prisma.exam.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: {
        period: { select: { id: true, name: true, order: true } },
        _count: { select: { scores: true } },
      },
      orderBy: { examDate: 'desc' },
    });

    return exams.map((exam) => this.mapExamForApi(exam));
  }

  async getExam(userId: string, assignmentId: string, examId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherAssignmentId: assignmentId },
      include: {
        period: { select: { id: true, name: true, order: true } },
        scores: {
          include: { student: { select: STUDENT_FOR_TEACHER } },
          orderBy: { student: { user: { lastName: 'asc' } } },
        },
      },
    });
    if (!exam) throw new NotFoundException('Examen no encontrado');
    return this.mapExamForApi(exam);
  }

  async createExam(userId: string, assignmentId: string, data: CreateExamDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const title = String(data?.title ?? '').trim();
    if (!title) throw new BadRequestException('El título es obligatorio.');
    const examDate = this.parseExamDate(data?.examDate);
    const maxScore = this.parseVigesimal(data?.maxScore ?? 20, 20) ?? 20;
    const periodId = await this.optionalPeriodId(assignment, data?.periodId);

    const exam = await this.prisma.exam.create({
      data: {
        teacherAssignmentId: assignmentId,
        teacherId: teacher.id,
        title,
        description:
          data?.description != null && String(data.description).trim() !== ''
            ? String(data.description)
            : undefined,
        examDate,
        maxScore,
        periodId,
      },
      include: { period: { select: { id: true, name: true, order: true } }, _count: { select: { scores: true } } },
    });
    return this.mapExamForApi(exam);
  }

  async updateExam(userId: string, assignmentId: string, examId: string, data: UpdateExamDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const existing = await this.prisma.exam.findFirst({
      where: { id: examId, teacherAssignmentId: assignmentId },
    });
    if (!existing) throw new NotFoundException('Examen no encontrado');

    const payload: Prisma.ExamUncheckedUpdateInput = {};
    if (data?.title !== undefined) {
      const title = String(data.title).trim();
      if (!title) throw new BadRequestException('El título es obligatorio.');
      payload.title = title;
    }
    if (data?.description !== undefined) {
      payload.description = String(data.description).trim() === '' ? null : String(data.description);
    }
    if (data?.examDate !== undefined && data.examDate !== null && String(data.examDate).trim() !== '') {
      payload.examDate = this.parseExamDate(data.examDate);
    }
    if (data?.maxScore !== undefined && data.maxScore !== null) {
      payload.maxScore = this.parseVigesimal(data.maxScore, 20) ?? existing.maxScore;
    }
    if (data?.periodId !== undefined) {
      payload.periodId = await this.optionalPeriodId(assignment, data.periodId);
    }

    const exam = await this.prisma.exam.update({
      where: { id: examId },
      data: payload,
      include: { period: { select: { id: true, name: true, order: true } }, _count: { select: { scores: true } } },
    });
    return this.mapExamForApi(exam);
  }

  async deleteExam(userId: string, assignmentId: string, examId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const existing = await this.prisma.exam.findFirst({
      where: { id: examId, teacherAssignmentId: assignmentId },
    });
    if (!existing) throw new NotFoundException('Examen no encontrado');
    await this.prisma.exam.delete({ where: { id: examId } });
    return { deleted: true };
  }

  async saveExamScores(
    userId: string,
    assignmentId: string,
    examId: string,
    data: SaveExamScoresDto,
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherAssignmentId: assignmentId },
    });
    if (!exam) throw new NotFoundException('Examen no encontrado');

    const { records } = data;
    await this.assertStudentsInCourse(assignment, records.map((r) => r.studentId));

    await this.prisma.$transaction(
      records.map(({ studentId, notes, ...row }) => {
        const score = this.parseVigesimal(row.score, exam.maxScore);
        return this.prisma.examScore.upsert({
          where: { examId_studentId: { examId, studentId } },
          create: { examId, studentId, score, notes },
          update: { score, notes },
        });
      }),
    );

    return this.getExam(userId, assignmentId, examId);
  }

  async deleteExamScore(userId: string, assignmentId: string, examId: string, studentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const score = await this.prisma.examScore.findFirst({
      where: { examId, studentId, exam: { teacherAssignmentId: assignmentId } },
    });
    if (!score) throw new NotFoundException('Nota no encontrada');

    await this.prisma.examScore.delete({ where: { id: score.id } });
    return { deleted: true };
  }

  // ── MATERIALS ─────────────────────────────────────────────────────────────

  async getMaterials(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    return this.prisma.material.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: { unit: true, files: true, period: { select: { id: true, name: true, order: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createMaterial(userId: string, assignmentId: string, data: SaveMaterialDto, files?: Express.Multer.File[]) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);
    const title =
      String(data?.title ?? '').trim() ||
      files?.find((f) => f?.originalname)?.originalname ||
      'Material';
    const description =
      data?.description != null && String(data.description).trim() !== ''
        ? String(data.description)
        : undefined;
    const periodId = await this.optionalPeriodId(assignment, data?.periodId);

    const material = await this.prisma.material.create({
      data: {
        title,
        description,
        periodId,
        teacherAssignmentId: assignmentId,
        teacherId: teacher.id,
      },
    });

    if (files?.length) {
      await this.filesService.uploadMany(files, `materials/${material.id}`, userId, 'material', material.id);
    }

    return this.prisma.material.findUnique({
      where: { id: material.id },
      include: { files: true, unit: true, period: { select: { id: true, name: true, order: true } } },
    });
  }

  async updateMaterial(userId: string, assignmentId: string, materialId: string, data: SaveMaterialDto) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const material = await this.prisma.material.findFirst({ where: { id: materialId, teacherAssignmentId: assignmentId } });
    if (!material) throw new NotFoundException('Material not found');

    const payload: Prisma.MaterialUncheckedUpdateInput = {};
    if (data?.title !== undefined) {
      const title = String(data.title).trim();
      if (title) payload.title = title;
    }
    if (data?.description !== undefined) {
      payload.description = String(data.description).trim() === '' ? null : String(data.description);
    }
    if (data?.periodId !== undefined) {
      payload.periodId = await this.optionalPeriodId(assignment, data.periodId);
    }

    return this.prisma.material.update({
      where: { id: materialId },
      data: payload,
      include: { files: true, unit: true, period: { select: { id: true, name: true, order: true } } },
    });
  }

  async deleteMaterial(userId: string, assignmentId: string, materialId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const material = await this.prisma.material.findFirst({ where: { id: materialId, teacherAssignmentId: assignmentId } });
    if (!material) throw new NotFoundException('Material not found');
    await this.prisma.material.delete({ where: { id: materialId } });
    return { message: 'Material deleted' };
  }

  async addMaterialFiles(
    userId: string,
    assignmentId: string,
    materialId: string,
    files?: Express.Multer.File[],
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const material = await this.prisma.material.findFirst({
      where: { id: materialId, teacherAssignmentId: assignmentId },
    });
    if (!material) throw new NotFoundException('Material not found');

    const toUpload = (files ?? []).filter((f) => f?.buffer?.length && (f.originalname ?? '').length);
    if (toUpload.length) {
      await this.filesService.uploadMany(toUpload, `materials/${material.id}`, userId, 'material', material.id);
    }

    return this.prisma.material.findUnique({
      where: { id: materialId },
      include: { files: true, unit: true },
    });
  }

  async deleteMaterialFile(userId: string, assignmentId: string, materialId: string, fileId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const file = await this.prisma.fileObject.findFirst({
      where: {
        id: fileId,
        materialId,
        material: { teacherAssignmentId: assignmentId },
      },
    });
    if (!file) throw new NotFoundException('File not found');

    await this.filesService.delete(fileId, userId);
    return { message: 'File deleted' };
  }

  // ── COMUNICADOS (curso) ────────────────────────────────────────────────────

  async getCourseAnnouncements(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    return this.prisma.announcement.findMany({
      where: { teacherAssignmentId: assignmentId },
      orderBy: { createdAt: 'desc' },
      include: {
        author: { select: { firstName: true, lastName: true } },
        attachments: true,
      },
    });
  }

  async createCourseAnnouncement(
    userId: string,
    assignmentId: string,
    data: CreateCourseAnnouncementDto,
    files?: Express.Multer.File[],
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const type = this.parseAnnouncementType(data.type);
    const priority = this.parseAnnouncementPriority(data.priority);

    const announcement = await this.prisma.announcement.create({
      data: {
        authorId: userId,
        teacherAssignmentId: assignmentId,
        title: String(data.title ?? '').trim(),
        content: String(data.content ?? '').trim(),
        type,
        priority,
        targetRoles: ['STUDENT', 'PARENT'],
        publishedAt: new Date(),
      },
    });

    if (files?.length) {
      const toUpload = files.filter(
        (f) => f?.buffer && f.buffer.length > 0 && (f.originalname ?? '').length > 0,
      );
      if (toUpload.length) {
        await this.filesService.uploadMany(
          toUpload,
          `announcements/${announcement.id}`,
          userId,
          'announcement',
          announcement.id,
        );
      }
    }

    return this.prisma.announcement.findUnique({
      where: { id: announcement.id },
      include: {
        author: { select: { firstName: true, lastName: true } },
        attachments: true,
      },
    });
  }

  private parseAnnouncementType(raw?: string): AnnouncementType {
    const u = (raw ?? 'GENERAL').toString().toUpperCase();
    if (u === 'ACADEMIC' || u === 'EVENT' || u === 'URGENT' || u === 'GENERAL') return u as AnnouncementType;
    return 'GENERAL';
  }

  private parseAnnouncementPriority(raw?: string): AnnouncementPriority {
    const u = (raw ?? 'MEDIUM').toString().toUpperCase();
    if (u === 'LOW' || u === 'MEDIUM' || u === 'HIGH') return u as AnnouncementPriority;
    return 'MEDIUM';
  }

  // ── PROFILE ───────────────────────────────────────────────────────────────

  async getProfile(userId: string) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, email: true, firstName: true, lastName: true, phone: true, avatarUrl: true } },
        assignments: { where: { isActive: true }, include: { course: true, section: true } },
      },
    });
    if (!teacher) throw new NotFoundException('Teacher profile not found');
    return teacher;
  }

  async updateProfile(userId: string, data: UpdateTeacherProfileDto) {
    const teacher = await this.getTeacherByUserId(userId);

    if (data.bio !== undefined) {
      await this.prisma.teacher.update({ where: { id: teacher.id }, data: { bio: data.bio } });
    }
    if (data.phone !== undefined) {
      await this.prisma.user.update({ where: { id: userId }, data: { phone: data.phone } });
    }
    return this.getProfile(userId);
  }

  async uploadProfilePhoto(userId: string, file: Express.Multer.File) {
    const result = await this.r2.uploadPublic(file, `profiles/${userId}`);
    await this.prisma.user.update({ where: { id: userId }, data: { avatarUrl: result.url } });
    return { avatarUrl: result.url };
  }

  private parseTaskDelivery(raw: unknown): TaskDeliveryType {
    if (raw === 'TEXTO' || raw === 'AMBOS' || raw === 'EN_CLASE' || raw === 'ARCHIVO') {
      return raw as TaskDeliveryType;
    }
    const r = String(raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_');
    if (r === 'texto') return 'TEXTO';
    if (r === 'ambos') return 'AMBOS';
    if (r === 'clase' || r === 'en_clase' || r === 'enclase') return 'EN_CLASE';
    if (r === 'archivo' || r === 'file') return 'ARCHIVO';
    return 'ARCHIVO';
  }

  private deliveryTypeToApi(d: TaskDeliveryType): string {
    switch (d) {
      case 'TEXTO':
        return 'texto';
      case 'AMBOS':
        return 'ambos';
      case 'EN_CLASE':
        return 'clase';
      default:
        return 'archivo';
    }
  }

  private parseVigesimal(raw: unknown, max = 20): number | null {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const n = Number(String(raw).replace(',', '.'));
    if (!Number.isFinite(n)) throw new BadRequestException('La nota no es válida.');
    if (n < 0 || n > max) throw new BadRequestException(`La nota debe estar entre 0 y ${max}.`);
    return Math.round(n * 10) / 10;
  }

  private parseExamDate(raw: unknown): Date {
    const d = new Date(String(raw ?? ''));
    if (Number.isNaN(d.getTime())) throw new BadRequestException('La fecha del examen no es válida.');
    return d;
  }

  private async assertPeriodInAssignment(
    assignment: { academicYearId?: string | null; section?: { academicYearId?: string | null } | null },
    periodId: string,
  ) {
    const academicYearId = assignment.academicYearId ?? assignment.section?.academicYearId;
    const period = await this.prisma.period.findFirst({
      where: academicYearId ? { id: periodId, academicYearId } : { id: periodId },
    });
    if (!period) throw new BadRequestException('El bimestre no pertenece a este año lectivo.');
    return period;
  }

  private async optionalPeriodId(
    assignment: { academicYearId?: string | null; section?: { academicYearId?: string | null } | null },
    raw: unknown,
  ): Promise<string | null> {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const period = await this.assertPeriodInAssignment(assignment, String(raw).trim());
    return period.id;
  }

  private mapExamForApi<T extends Record<string, unknown>>(exam: T) {
    const rawCount = exam._count as { scores?: number } | undefined;
    const scores = exam.scores as Array<{ score?: number | null }> | undefined;
    const scoresCount =
      typeof rawCount?.scores === 'number'
        ? rawCount.scores
        : Array.isArray(scores)
          ? scores.length
          : 0;
    const { _count, ...rest } = exam as Record<string, unknown>;
    return { ...rest, scoresCount };
  }

  private parseMaxSubmissions(raw: unknown): number {
    if (raw === undefined || raw === null || raw === '') return 1;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 1;
    return Math.max(1, Math.min(20, Math.floor(n)));
  }

  /**
   * Expone `deliveryType` en slugs del front (`archivo` | `texto` | `ambos` | `clase`).
   * Añade `submissionsCount`, `submitted`, `gradedCount` y `pending` que el portal Angular espera
   * (antes solo existía `_count.submissions`, que el cliente no lee).
   */
  private mapTaskForApi<T extends Record<string, unknown>>(
    task: T,
    opts?: { gradedCountOverride?: number },
  ) {
    const dt = (task.deliveryType as TaskDeliveryType | undefined) ?? 'ARCHIVO';
    const rawCount = task._count as { submissions?: number } | undefined;
    const subs = task.submissions as Array<{ status?: string }> | undefined;
    const totalSubs =
      typeof rawCount?.submissions === 'number'
        ? rawCount.submissions
        : Array.isArray(subs)
          ? subs.length
          : 0;

    let gradedCount: number;
    if (opts?.gradedCountOverride !== undefined) {
      gradedCount = opts.gradedCountOverride;
    } else if (Array.isArray(subs)) {
      gradedCount = subs.filter((s) => s.status === 'GRADED').length;
    } else {
      gradedCount = 0;
    }

    const pending = Math.max(0, totalSubs - gradedCount);

    const { _count, submissions, ...rest } = task as Record<string, unknown>;

    return {
      ...rest,
      deliveryType: this.deliveryTypeToApi(dt),
      submissionsCount: totalSubs,
      submitted: totalSubs,
      gradedCount,
      pending,
    };
  }
}
