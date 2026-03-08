import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../files/files.service';
import { R2Service } from '../files/r2.service';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { TaskStatus, AttendanceStatus } from '@prisma/client';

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
      where: { id: assignmentId, teacherId },
      include: { course: true, section: true },
    });
    if (!assignment) throw new ForbiddenException('Assignment not found or access denied');
    return assignment;
  }

  // ── COURSES ──────────────────────────────────────────────────────────────

  async getCourses(userId: string, query: { search?: string; period?: string }) {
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

  async getCourse(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    return this.validateAssignment(teacher.id, assignmentId);
  }

  async getCourseStudents(userId: string, assignmentId: string, search?: string) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const where: any = { sectionId: assignment.sectionId, status: 'ACTIVE' };
    if (search) {
      where.student = {
        user: { OR: [{ firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }] },
      };
    }

    return this.prisma.enrollment.findMany({
      where,
      include: { student: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } } } } },
    });
  }

  async getCourseStudent(userId: string, assignmentId: string, studentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    const assignment = await this.validateAssignment(teacher.id, assignmentId);

    const enrollment = await this.prisma.enrollment.findFirst({
      where: { sectionId: assignment.sectionId, studentId, status: 'ACTIVE' },
      include: { student: { include: { user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } } } } },
    });
    if (!enrollment) throw new NotFoundException('Student not in this section');
    return enrollment;
  }

  // ── TASKS ─────────────────────────────────────────────────────────────────

  async getTasks(userId: string, assignmentId: string, query: { status?: TaskStatus; search?: string }) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const where: any = { teacherAssignmentId: assignmentId };
    if (query.status) where.status = query.status;
    if (query.search) where.title = { contains: query.search, mode: 'insensitive' };

    return this.prisma.task.findMany({
      where,
      include: {
        attachments: true,
        unit: true,
        _count: { select: { submissions: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
  }

  async getTask(userId: string, assignmentId: string, taskId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({
      where: { id: taskId, teacherAssignmentId: assignmentId },
      include: { attachments: true, unit: true, submissions: { include: { student: { include: { user: true } } } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  async createTask(
    userId: string,
    assignmentId: string,
    data: any,
    files?: Express.Multer.File[],
  ) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.create({
      data: {
        ...data,
        teacherAssignmentId: assignmentId,
        teacherId: teacher.id,
        dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
      },
    });

    if (files?.length) {
      await this.filesService.uploadMany(files, `tasks/${task.id}`, userId, 'task', task.id);
    }

    return task;
  }

  async updateTask(userId: string, assignmentId: string, taskId: string, data: any) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const task = await this.prisma.task.findFirst({ where: { id: taskId, teacherAssignmentId: assignmentId } });
    if (!task) throw new NotFoundException('Task not found');

    return this.prisma.task.update({
      where: { id: taskId },
      data: { ...data, dueDate: data.dueDate ? new Date(data.dueDate) : undefined },
    });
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

  async getSubmissions(userId: string, assignmentId: string, taskId: string, query: { status?: string; search?: string }) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const where: any = { taskId };
    if (query.status) where.status = query.status;
    if (query.search) {
      where.student = {
        user: { OR: [{ firstName: { contains: query.search, mode: 'insensitive' } }, { lastName: { contains: query.search, mode: 'insensitive' } }] },
      };
    }

    return this.prisma.submission.findMany({
      where,
      include: { student: { include: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } } }, attachments: true },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async gradeSubmission(userId: string, assignmentId: string, taskId: string, submissionId: string, data: { score: number; feedback?: string }) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const submission = await this.prisma.submission.findFirst({ where: { id: submissionId, taskId } });
    if (!submission) throw new NotFoundException('Submission not found');

    return this.prisma.submission.update({
      where: { id: submissionId },
      data: { score: data.score, feedback: data.feedback, status: 'GRADED', gradedAt: new Date() },
    });
  }

  // ── ATTENDANCE ────────────────────────────────────────────────────────────

  async getAttendance(userId: string, assignmentId: string, date?: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const where: any = { teacherAssignmentId: assignmentId };
    if (date) where.date = new Date(date);

    return this.prisma.attendance.findMany({
      where,
      include: { student: { include: { user: { select: { firstName: true, lastName: true } } } } },
      orderBy: [{ date: 'desc' }, { student: { user: { lastName: 'asc' } } }],
    });
  }

  async saveAttendance(userId: string, assignmentId: string, records: Array<{ studentId: string; status: AttendanceStatus; date: string; notes?: string }>) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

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
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        period: true,
      },
      orderBy: [{ period: { order: 'asc' } }, { student: { user: { lastName: 'asc' } } }],
    });
  }

  async saveGrade(userId: string, assignmentId: string, data: { studentId: string; periodId: string; score: number; notes?: string }) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    return this.prisma.grade.upsert({
      where: { teacherAssignmentId_studentId_periodId: { teacherAssignmentId: assignmentId, studentId: data.studentId, periodId: data.periodId } },
      create: { teacherAssignmentId: assignmentId, studentId: data.studentId, periodId: data.periodId, score: data.score, notes: data.notes },
      update: { score: data.score, notes: data.notes },
    });
  }

  async updateGrade(userId: string, assignmentId: string, gradeId: string, data: { score?: number; notes?: string }) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const grade = await this.prisma.grade.findFirst({ where: { id: gradeId, teacherAssignmentId: assignmentId } });
    if (!grade) throw new NotFoundException('Grade not found');

    return this.prisma.grade.update({ where: { id: gradeId }, data });
  }

  // ── MATERIALS ─────────────────────────────────────────────────────────────

  async getMaterials(userId: string, assignmentId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    return this.prisma.material.findMany({
      where: { teacherAssignmentId: assignmentId },
      include: { unit: true, files: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createMaterial(userId: string, assignmentId: string, data: any, files?: Express.Multer.File[]) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const material = await this.prisma.material.create({
      data: { ...data, teacherAssignmentId: assignmentId, teacherId: teacher.id },
    });

    if (files?.length) {
      await this.filesService.uploadMany(files, `materials/${material.id}`, userId, 'material', material.id);
    }

    return this.prisma.material.findUnique({ where: { id: material.id }, include: { files: true, unit: true } });
  }

  async updateMaterial(userId: string, assignmentId: string, materialId: string, data: any) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const material = await this.prisma.material.findFirst({ where: { id: materialId, teacherAssignmentId: assignmentId } });
    if (!material) throw new NotFoundException('Material not found');
    return this.prisma.material.update({ where: { id: materialId }, data });
  }

  async deleteMaterial(userId: string, assignmentId: string, materialId: string) {
    const teacher = await this.getTeacherByUserId(userId);
    await this.validateAssignment(teacher.id, assignmentId);

    const material = await this.prisma.material.findFirst({ where: { id: materialId, teacherAssignmentId: assignmentId } });
    if (!material) throw new NotFoundException('Material not found');
    await this.prisma.material.delete({ where: { id: materialId } });
    return { message: 'Material deleted' };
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

  async updateProfile(userId: string, data: { bio?: string; specialty?: string; phone?: string }) {
    const teacher = await this.getTeacherByUserId(userId);

    await this.prisma.teacher.update({ where: { id: teacher.id }, data: { bio: data.bio, specialty: data.specialty } });
    if (data.phone !== undefined) {
      await this.prisma.user.update({ where: { id: userId }, data: { phone: data.phone } });
    }
    return this.getProfile(userId);
  }

  async uploadProfilePhoto(userId: string, file: Express.Multer.File) {
    const result = await this.r2.upload(file, `profiles/${userId}`);
    await this.prisma.user.update({ where: { id: userId }, data: { avatarUrl: result.url } });
    return { avatarUrl: result.url };
  }
}
