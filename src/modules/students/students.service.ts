import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../files/files.service';
import { R2Service } from '../files/r2.service';
import { hashPassword } from '../../common/utils/password.util';
import { generateTemporaryPassword } from '../../common/utils/initial-password.util';
import { CreateStudentDto, QueryStudentsDto, UpdateStudentDto } from './dto/create-student.dto';
import { AddParentToStudentDto } from './dto/add-parent.dto';
import {
  buildPaginationMeta,
  paginationToSkipTake,
} from '../../common/dtos/pagination.dto';
import { refreshOverdueTuition, ensureMonthlyTuitionForStudents, summarizeTuition, PENSION_CATEGORY, generateMonthlyTuition, startOfToday } from '../enrollments/tuition.util';
import { Prisma, PaymentStatus, StudentStatus, UserStatus } from '@prisma/client';
import { duplicatedIndex } from '../../common/utils/unique-conflict.util';
import { normalizeEmail } from '../../common/utils/username.util';
import { assertUsernameAndEmailAvailable } from '../../common/utils/user-lookup.util';
import {
  formatStudentAccessCode,
  nextSequenceFromCodes,
  studentCodePrefix,
} from '../../common/utils/student-code.util';

@Injectable()
export class StudentsService {
  private readonly logger = new Logger(StudentsService.name);

  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  async findAll(query: QueryStudentsDto) {
    const { page = 1, pageSize = 20, grade, level, section, status, search, academicYearId } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));
    const year = await this.resolveAcademicYear(academicYearId);

    const where: any = {};
    if (status) where.status = status;
    if (grade) where.grade = { contains: grade, mode: 'insensitive' };
    if (level) where.level = { contains: level, mode: 'insensitive' };
    if (search) {
      where.OR = [
        { studentCode: { contains: search, mode: 'insensitive' } },
        { dni: { contains: search, mode: 'insensitive' } },
        {
          user: {
            OR: [
              { username: { contains: search, mode: 'insensitive' } },
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      ];
    }
    if (section) {
      where.enrollments = {
        some: { section: { name: section }, academicYearId: year?.id, status: 'ACTIVE' },
      };
    }

    const enrollmentWhere = year ? { academicYearId: year.id } : { academicYear: { status: 'ACTIVE' as const } };

    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        skip,
        take,
        include: {
          user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
          enrollments: {
            where: enrollmentWhere,
            include: { section: true, academicYear: true },
            orderBy: { enrolledAt: 'desc' },
          },
        },
        orderBy: { user: { lastName: 'asc' } },
      }),
      this.prisma.student.count({ where }),
    ]);

    const missingEnrollment = data.filter(
      (s) => s.status === 'ACTIVE' && !(s.enrollments?.length) && (s.grade || '').trim(),
    );
    for (const student of missingEnrollment) {
      try {
        await this.ensureCurrentYearEnrollment(student.id, student.grade, student.level);
      } catch {
        // Sin año vigente o grado, se deja sin matrícula.
      }
    }
    if (missingEnrollment.length && year) {
      const fresh = await this.prisma.enrollment.findMany({
        where: { studentId: { in: missingEnrollment.map((s) => s.id) }, academicYearId: year.id },
        include: { section: true, academicYear: true },
      });
      const byStudent = new Map(fresh.map((e) => [e.studentId, e]));
      for (const student of data) {
        const enrollment = byStudent.get(student.id);
        if (enrollment && !student.enrollments.length) student.enrollments.push(enrollment);
      }
    }

    const activeEnrollments = data.flatMap((s) =>
      s.enrollments
        .filter((e) => e.status === 'ACTIVE')
        .map((e) => ({ studentId: s.id, academicYearId: e.academicYearId, enrolledAt: e.enrolledAt })),
    );
    await ensureMonthlyTuitionForStudents(this.prisma, activeEnrollments);

    const studentIds = data.map((s) => s.id);
    const pensions = studentIds.length
      ? await this.prisma.payment.findMany({
          where: {
            studentId: { in: studentIds },
            category: PENSION_CATEGORY,
            ...(year
              ? { dueDate: { gte: year.startDate, lte: year.endDate } }
              : {}),
          },
          select: { studentId: true, status: true, dueDate: true },
        })
      : [];

    const pensionsByStudent = new Map<string, typeof pensions>();
    for (const payment of pensions) {
      const studentId = payment.studentId ?? '';
      const list = pensionsByStudent.get(studentId) ?? [];
      list.push(payment);
      pensionsByStudent.set(studentId, list);
    }

    const withTuition = data.map((student) => ({
      ...student,
      tuition: summarizeTuition(pensionsByStudent.get(student.id) ?? []),
    }));

    return {
      success: true,
      data: withTuition,
      meta: {
        ...buildPaginationMeta(total, Number(page), Number(pageSize)),
        academicYear: year ? { id: year.id, name: year.name, status: year.status } : null,
      },
    };
  }

  private async resolveAcademicYear(academicYearId?: string) {
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } });
      if (year) return year;
    }
    const active = await this.prisma.academicYear.findFirst({
      where: { status: 'ACTIVE' },
      orderBy: { startDate: 'desc' },
    });
    if (active) return active;
    return this.prisma.academicYear.findFirst({ orderBy: { startDate: 'desc' } });
  }

  async create(dto: CreateStudentDto) {
    if (!(dto.grade || '').trim()) {
      throw new BadRequestException('El grado es obligatorio: el alumno se matricula en el año vigente.');
    }

    const email = normalizeEmail(dto.email);
    if (email) {
      const taken = await this.prisma.user.findUnique({ where: { email } });
      if (taken) throw new ConflictException('Email already registered');
    }

    const dni = (dto.dni || '').replace(/\D/g, '');
    if (dni.length < 8) {
      throw new BadRequestException('El DNI es obligatorio y debe tener al menos 8 dígitos.');
    }

    const studentRole = await this.prisma.role.findUnique({ where: { name: 'STUDENT' } });
    if (!studentRole) throw new BadRequestException('STUDENT role not configured');

    const tempPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(tempPassword);
    const year = new Date().getFullYear();
    const maxAttempts = 5;
    let createdCode: string | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const studentCode = await this.allocateStudentAccessCode(year);
      try {
        await assertUsernameAndEmailAvailable(this.prisma, studentCode, email);

        await this.prisma.user.create({
          data: {
            username: studentCode,
            email,
            passwordHash,
            mustChangePassword: true,
            firstName: dto.firstName,
            lastName: dto.lastName,
            phone: dto.phone,
            roleId: studentRole.id,
            student: {
              create: {
                studentCode,
                dni,
                grade: dto.grade,
                level: dto.level,
                birthDate: dto.birthDate ? new Date(dto.birthDate) : undefined,
                gender: dto.gender,
                address: dto.address,
                bloodType: dto.bloodType,
                medicalNotes: dto.medicalNotes,
              },
            },
          },
        });

        createdCode = studentCode;
        break;
      } catch (err) {
        // Otra alta se llevó el mismo código: se prueba con el siguiente.
        if (!this.isCodeTaken(err)) throw err;
      }
    }

    if (!createdCode) {
      throw new ConflictException('No se pudo asignar un código de alumno. Intenta de nuevo.');
    }
    const student = await this.enrollNewStudent(createdCode, dto.grade, dto.level);
    // Se muestra una sola vez: en la base solo queda el hash.
    return { ...student, tempPassword };
  }

  private async enrollNewStudent(studentCode: string, grade?: string, level?: string) {
    const student = await this.prisma.student.findUnique({ where: { studentCode } });
    if (!student) throw new NotFoundException('Student not found');
    await this.ensureCurrentYearEnrollment(student.id, grade || student.grade, level || student.level);
    return this.findOne(student.id);
  }

  async ensureCurrentYearEnrollment(studentId: string, grade?: string | null, level?: string | null) {
    const year = await this.resolveAcademicYear();
    if (!year) throw new BadRequestException('No hay un año académico vigente para matricular al alumno.');
    const gradeName = (grade || '').trim();
    if (!gradeName) {
      throw new BadRequestException('El grado es obligatorio para matricular al alumno en el año vigente.');
    }

    const existing = await this.prisma.enrollment.findUnique({
      where: { studentId_academicYearId: { studentId, academicYearId: year.id } },
    });
    if (existing) {
      if (existing.status === 'ACTIVE') {
        await generateMonthlyTuition(this.prisma, {
          studentId,
          academicYearId: year.id,
          enrolledAt: existing.enrolledAt,
        });
      }
      return existing;
    }

    const section = await this.findOrCreateSection(year.id, gradeName, level);
    const enrollment = await this.prisma.enrollment.create({
      data: {
        studentId,
        sectionId: section.id,
        academicYearId: year.id,
        status: 'ACTIVE',
      },
    });
    await this.prisma.student.update({
      where: { id: studentId },
      data: { grade: gradeName, level: level || undefined, status: 'ACTIVE' },
    });
    await generateMonthlyTuition(this.prisma, {
      studentId,
      academicYearId: year.id,
      enrolledAt: enrollment.enrolledAt,
    });
    return enrollment;
  }

  private async findOrCreateSection(academicYearId: string, grade: string, level?: string | null) {
    const existing = await this.prisma.section.findFirst({
      where: { academicYearId, grade: { equals: grade, mode: 'insensitive' } },
      orderBy: { name: 'asc' },
    });
    if (existing) return existing;
    return this.prisma.section.create({
      data: {
        name: 'A',
        grade,
        level: level || undefined,
        academicYearId,
        capacity: 30,
      },
    });
  }

  /** Siguiente código `sYYYYNNN` según el correlativo numérico más alto del año. */
  private async allocateStudentAccessCode(year: number): Promise<string> {
    const prefix = studentCodePrefix(year);
    const [students, users] = await Promise.all([
      this.prisma.student.findMany({
        where: { studentCode: { startsWith: prefix, mode: 'insensitive' } },
        select: { studentCode: true },
      }),
      this.prisma.user.findMany({
        where: { username: { startsWith: prefix, mode: 'insensitive' } },
        select: { username: true },
      }),
    ]);
    const sequence = nextSequenceFromCodes(
      [...students.map((s) => s.studentCode), ...users.map((u) => u.username)],
      prefix,
    );
    return formatStudentAccessCode(year, sequence);
  }

  private isCodeTaken(err: unknown): boolean {
    if (err instanceof ConflictException) return err.message === 'Username already taken';
    return /username|studentCode/.test(duplicatedIndex(err));
  }

  async findOne(id: string) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
        enrollments: { include: { section: true, academicYear: true }, orderBy: { enrolledAt: 'desc' } },
        parentLinks: { include: { parent: { include: { user: { select: { username: true, firstName: true, lastName: true, email: true, phone: true } } } } } },
      },
    });
    if (!student) throw new NotFoundException('Student not found');
    return student;
  }

  async update(id: string, dto: UpdateStudentDto) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    const updateData: any = {};
    if (dto.dni !== undefined) updateData.dni = dto.dni;
    if (dto.grade !== undefined) updateData.grade = dto.grade;
    if (dto.level !== undefined) updateData.level = dto.level;
    if (dto.birthDate) updateData.birthDate = new Date(dto.birthDate);
    if (dto.gender) updateData.gender = dto.gender;
    if (dto.address !== undefined) updateData.address = dto.address;
    if (dto.bloodType !== undefined) updateData.bloodType = dto.bloodType;
    if (dto.medicalNotes !== undefined) updateData.medicalNotes = dto.medicalNotes;

    const updated = await this.prisma.student.update({
      where: { id },
      data: updateData,
      include: {
        user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
      },
    });

    // Update user fields
    if (dto.firstName || dto.lastName || dto.phone !== undefined) {
      await this.prisma.user.update({
        where: { id: student.userId },
        data: {
          ...(dto.firstName && { firstName: dto.firstName }),
          ...(dto.lastName && { lastName: dto.lastName }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
        },
      });
    }
    return updated;
  }

  async getAcademicHistory(id: string) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.enrollment.findMany({
      where: { studentId: id },
      include: { section: true, academicYear: true },
      orderBy: { enrolledAt: 'desc' },
    });
  }

  async getGrades(id: string) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.grade.findMany({
      where: { studentId: id },
      include: {
        period: true,
        teacherAssignment: { include: { course: true, section: true } },
      },
      orderBy: [{ period: { order: 'asc' } }],
    });
  }

  async getAttendance(id: string) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.attendance.findMany({
      where: { studentId: id },
      include: { teacherAssignment: { include: { course: true } } },
      orderBy: { date: 'desc' },
    });
  }

  async getParents(id: string) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.studentParent.findMany({
      where: { studentId: id },
      include: {
        parent: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
          },
        },
      },
    });
  }

  async addParent(id: string, dto: AddParentToStudentDto) {
    const [student, parent] = await Promise.all([
      this.prisma.student.findUnique({ where: { id } }),
      this.prisma.parent.findUnique({ where: { id: dto.parentId } }),
    ]);
    if (!student) throw new NotFoundException('Student not found');
    if (!parent) throw new NotFoundException('Parent not found');

    const existing = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId: id, parentId: dto.parentId } },
    });
    if (existing) throw new ConflictException('Parent already linked');

    const link = await this.prisma.studentParent.create({
      data: { studentId: id, parentId: dto.parentId, isPrimary: dto.isPrimary ?? false },
    });

    await this.prisma.payment.updateMany({
      where: { studentId: id, parentId: null },
      data: { parentId: dto.parentId },
    });

    return link;
  }

  async removeParent(studentId: string, parentId: string) {
    const link = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId } },
    });
    if (!link) throw new NotFoundException('Relation not found');
    await this.prisma.studentParent.delete({
      where: { studentId_parentId: { studentId, parentId } },
    });
    return { message: 'Parent removed' };
  }

  async getDocuments(studentId: string) {
    return this.prisma.fileObject.findMany({
      where: { ownerType: 'student_doc', studentDocId: studentId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async uploadDocument(
    studentId: string,
    files: Express.Multer.File[],
    uploaderId: string,
  ) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    return this.filesService.uploadMany(files, `students/${studentId}/docs`, uploaderId, 'student_doc', studentId);
  }

  async deleteDocument(studentId: string, docId: string) {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: docId, ownerType: 'student_doc', studentDocId: studentId },
    });
    if (!file) throw new NotFoundException('Document not found');
    await this.r2.delete(file.bucketKey);
    await this.prisma.fileObject.delete({ where: { id: docId } });
    return { message: 'Document deleted' };
  }

  async downloadDocument(studentId: string, docId: string): Promise<string> {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: docId, ownerType: 'student_doc', studentDocId: studentId },
    });
    if (!file) throw new NotFoundException('Document not found');
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  async importBulk(records: Record<string, unknown>[]) {
    // TODO: Parse CSV/Excel, validate, create users + students in bulk
    return { message: 'Import not yet implemented', received: records.length };
  }

  async updateAccountStatus(id: string, status: 'ACTIVE' | 'SUSPENDED', reason?: string) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    if (status === 'SUSPENDED') {
      const motivo = (reason || '').trim();
      if (motivo.length < 3) {
        throw new BadRequestException('Indica el motivo de la suspensión.');
      }
      await this.prisma.$transaction([
        this.prisma.student.update({
          where: { id },
          data: { status: StudentStatus.SUSPENDED, suspendReason: motivo, suspendedAt: new Date() },
        }),
        this.prisma.user.update({
          where: { id: student.userId },
          data: { status: UserStatus.SUSPENDED },
        }),
      ]);
      return this.findOne(id);
    }

    await this.prisma.$transaction([
      this.prisma.student.update({
        where: { id },
        data: { status: StudentStatus.ACTIVE, suspendedAt: null },
      }),
      this.prisma.user.update({
        where: { id: student.userId },
        data: { status: UserStatus.ACTIVE },
      }),
    ]);
    if (student.grade) {
      await this.ensureCurrentYearEnrollment(id, student.grade, student.level);
    }
    return this.findOne(id);
  }

  async getPayments(id: string) {
    const student = await this.findOne(id);
    const activeEnrollments = student.enrollments.filter((e) => e.status === 'ACTIVE');
    if (activeEnrollments.length) {
      await ensureMonthlyTuitionForStudents(
        this.prisma,
        activeEnrollments.map((e) => ({
          studentId: id,
          academicYearId: e.academicYearId,
          enrolledAt: e.enrolledAt,
        })),
      );
    } else {
      await refreshOverdueTuition(this.prisma, id);
    }
    return this.prisma.payment.findMany({
      where: { studentId: id },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createPayment(
    id: string,
    dto: {
      concept: string;
      amount: number;
      dueDate?: string;
      paidAt?: string;
      status?: PaymentStatus;
      paymentMethod?: string;
      reference?: string;
      notes?: string;
      category?: string;
    },
  ) {
    await this.findOne(id);
    const parentLink = await this.prisma.studentParent.findFirst({
      where: { studentId: id },
      orderBy: { isPrimary: 'desc' },
    });

    const status = dto.status ?? PaymentStatus.PENDING;
    return this.prisma.payment.create({
      data: {
        studentId: id,
        parentId: parentLink?.parentId ?? null,
        amount: dto.amount,
        category: dto.category || 'otros',
        description: dto.notes ? `${dto.concept} — ${dto.notes}` : dto.concept,
        status,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        paidAt: status === PaymentStatus.PAID ? (dto.paidAt ? new Date(dto.paidAt) : new Date()) : null,
      },
    });
  }

  async updatePayment(
    studentId: string,
    paymentId: string,
    data: { status: PaymentStatus; notes?: string },
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, studentId },
    });
    if (!payment) throw new NotFoundException('Payment not found');

    let status = data.status;
    if (status === PaymentStatus.PENDING && payment.dueDate && payment.dueDate < startOfToday()) {
      status = PaymentStatus.OVERDUE;
    }

    return this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        status,
        notes: data.notes !== undefined ? data.notes : payment.notes,
        paidAt: status === PaymentStatus.PAID ? new Date() : (status === PaymentStatus.CANCELLED ? null : payment.paidAt),
      },
    });
  }

  async remove(id: string, actorId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: { user: { select: { avatarUrl: true } } },
    });
    if (!student) throw new NotFoundException('Student not found');

    const submissions = await this.prisma.submission.findMany({
      where: { studentId: id },
      select: { id: true },
    });
    const justifications = await this.prisma.justification.findMany({
      where: { studentId: id },
      select: { id: true },
    });
    const messages = await this.prisma.message.findMany({
      where: { senderId: student.userId },
      select: { id: true },
    });
    const announcements = await this.prisma.announcement.findMany({
      where: { authorId: student.userId },
      select: { id: true },
    });

    const studentFiles: Prisma.FileObjectWhereInput = {
      OR: [
        { studentDocId: id },
        { submissionId: { in: submissions.map((s) => s.id) } },
        { justificationId: { in: justifications.map((j) => j.id) } },
        { messageId: { in: messages.map((m) => m.id) } },
        { announcementId: { in: announcements.map((a) => a.id) } },
        { ownerId: student.userId },
      ],
    };

    const fileKeys = await this.prisma.$transaction(async (tx) => {
      // Sin estas claves no habría forma de localizar después los documentos del alumno.
      const files = await tx.fileObject.findMany({
        where: studentFiles,
        select: { bucketKey: true },
      });
      await tx.fileObject.deleteMany({ where: studentFiles });
      await tx.announcementRead.deleteMany({
        where: {
          OR: [
            { userId: student.userId },
            { announcementId: { in: announcements.map((a) => a.id) } },
          ],
        },
      });
      await tx.examScore.deleteMany({ where: { studentId: id } });
      await tx.grade.deleteMany({ where: { studentId: id } });
      await tx.attendance.deleteMany({ where: { studentId: id } });
      await tx.campusAttendance.deleteMany({ where: { studentId: id } });
      await tx.submission.deleteMany({ where: { studentId: id } });
      await tx.justification.deleteMany({ where: { studentId: id } });
      // Lo cobrado se conserva para la contabilidad, sin nada que identifique a la familia.
      await tx.payment.updateMany({
        where: { studentId: id, status: 'PAID' },
        data: { studentId: null, parentId: null, description: null, notes: null, receiptUrl: null },
      });
      await tx.payment.deleteMany({ where: { studentId: id } });
      await tx.enrollment.deleteMany({ where: { studentId: id } });
      await tx.studentParent.deleteMany({ where: { studentId: id } });
      await tx.message.deleteMany({ where: { senderId: student.userId } });
      await tx.announcement.deleteMany({ where: { authorId: student.userId } });
      await tx.student.delete({ where: { id } });
      await tx.user.delete({ where: { id: student.userId } });
      return files.map((file) => file.bucketKey);
    });

    // El cliente S3 reintenta cada borrado. Si aun así falla, la clave queda en el registro.
    const pending = await this.r2.deleteMany(fileKeys, student.user.avatarUrl);
    this.logger.warn(
      `Alumno eliminado: alumno=${id} por=${actorId} archivos=${fileKeys.length} sin borrar=${pending.length}`,
    );
    return {
      message: pending.length
        ? `Alumno eliminado. Archivos que no se pudieron borrar del almacenamiento: ${pending.length}. Sus claves están en el registro del servidor.`
        : 'Alumno eliminado',
    };
  }
}
