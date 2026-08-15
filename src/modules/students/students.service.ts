import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../files/files.service';
import { R2Service } from '../files/r2.service';
import { hashPassword } from '../../common/utils/password.util';
import { CreateStudentDto, QueryStudentsDto } from './dto/create-student.dto';
import { AddParentToStudentDto } from './dto/add-parent.dto';
import {
  buildPaginationMeta,
  paginationToSkipTake,
} from '../../common/dtos/pagination.dto';
import { generateMonthlyTuition, refreshOverdueTuition } from '../enrollments/tuition.util';
import { Prisma, PaymentStatus, StudentStatus, UserStatus } from '@prisma/client';
import { normalizeEmail } from '../../common/utils/username.util';
import { assertUsernameAndEmailAvailable } from '../../common/utils/user-lookup.util';
import {
  formatStudentAccessCode,
  nextSequenceFromCodes,
  studentCodePrefix,
} from '../../common/utils/student-code.util';

@Injectable()
export class StudentsService {
  constructor(
    private prisma: PrismaService,
    private filesService: FilesService,
    private r2: R2Service,
  ) {}

  async findAll(query: QueryStudentsDto) {
    const { page = 1, pageSize = 20, grade, level, section, status, search } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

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
    // section filter still supported via enrollments for backward compatibility
    if (section) {
      where.enrollments = {
        some: { section: { name: section }, status: 'ACTIVE' },
      };
    }

    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        skip,
        take,
        include: {
          user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
          enrollments: {
            where: { academicYear: { status: 'ACTIVE' } },
            include: { section: true, academicYear: true },
            orderBy: { enrolledAt: 'desc' },
          },
        },
        orderBy: { user: { lastName: 'asc' } },
      }),
      this.prisma.student.count({ where }),
    ]);

    return {
      success: true,
      data,
      meta: buildPaginationMeta(total, Number(page), Number(pageSize)),
    };
  }

  async create(dto: CreateStudentDto) {
    const email = normalizeEmail(dto.email);
    if (email) {
      const taken = await this.prisma.user.findUnique({ where: { email } });
      if (taken) throw new ConflictException('Email already registered');
    }

    const dni = (dto.dni || '').replace(/\D/g, '');
    if (dni.length < 8) {
      throw new BadRequestException('El DNI es obligatorio y debe tener al menos 8 dígitos (también es la contraseña inicial).');
    }

    const studentRole = await this.prisma.role.findUnique({ where: { name: 'STUDENT' } });
    if (!studentRole) throw new BadRequestException('STUDENT role not configured');

    const passwordHash = await hashPassword(dni);
    const year = new Date().getFullYear();
    const maxAttempts = 5;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const studentCode = await this.allocateStudentAccessCode(year);
      try {
        await assertUsernameAndEmailAvailable(this.prisma, studentCode, email);

        await this.prisma.user.create({
          data: {
            username: studentCode,
            email,
            passwordHash,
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

        return this.prisma.student.findUnique({
          where: { studentCode },
          include: {
            user: {
              select: {
                id: true,
                username: true,
                email: true,
                firstName: true,
                lastName: true,
                phone: true,
                status: true,
                avatarUrl: true,
              },
            },
            enrollments: { include: { section: true, academicYear: true } },
            parentLinks: true,
          },
        });
      } catch (err) {
        if (this.isRetryableCodeConflict(err) && attempt < maxAttempts - 1) continue;
        this.rethrowUniqueConflict(err);
        throw err;
      }
    }

    throw new ConflictException('No se pudo asignar un código de alumno. Intenta de nuevo.');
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

  private isRetryableCodeConflict(err: unknown): boolean {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const target = this.uniqueTarget(err);
      return target.includes('username') || target.includes('studentcode') || target.includes('student_code');
    }
    if (err instanceof ConflictException) {
      const msg = err.message.toLowerCase();
      return msg.includes('username') || msg.includes('código') || msg.includes('code');
    }
    return false;
  }

  private rethrowUniqueConflict(err: unknown): void {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return;
    const target = this.uniqueTarget(err);
    if (target.includes('dni')) throw new ConflictException('DNI already registered');
    if (target.includes('email')) throw new ConflictException('Email already registered');
  }

  private uniqueTarget(err: Prisma.PrismaClientKnownRequestError): string {
    const target = err.meta?.target;
    return (Array.isArray(target) ? target.join(',') : String(target ?? '')).toLowerCase();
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

  async update(id: string, dto: Partial<CreateStudentDto>) {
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
      include: { user: true },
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

  async importBulk(records: any[]) {
    // TODO: Parse CSV/Excel, validate, create users + students in bulk
    return { message: 'Import not yet implemented', received: records.length };
  }

  async updateAccountStatus(id: string, status: 'ACTIVE' | 'SUSPENDED') {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');

    await this.prisma.$transaction([
      this.prisma.student.update({
        where: { id },
        data: { status: status === 'SUSPENDED' ? StudentStatus.SUSPENDED : StudentStatus.ACTIVE },
      }),
      this.prisma.user.update({
        where: { id: student.userId },
        data: { status: status === 'SUSPENDED' ? UserStatus.SUSPENDED : UserStatus.ACTIVE },
      }),
    ]);

    return this.findOne(id);
  }

  async getPayments(id: string) {
    const student = await this.findOne(id);
    const current = student.enrollments.find(
      (e) => e.academicYear?.status === 'ACTIVE' && e.status === 'ACTIVE',
    );
    if (current) {
      await generateMonthlyTuition(this.prisma, {
        studentId: id,
        academicYearId: current.academicYearId,
        enrolledAt: current.enrolledAt,
      });
    }
    await refreshOverdueTuition(this.prisma, id);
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
    data: { status: PaymentStatus },
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, studentId },
    });
    if (!payment) throw new NotFoundException('Payment not found');

    return this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        status: data.status,
        paidAt: data.status === PaymentStatus.PAID ? new Date() : payment.paidAt,
      },
    });
  }
}
