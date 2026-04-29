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
import { normalizeEmail, normalizeUsername } from '../../common/utils/username.util';
import { assertUsernameAndEmailAvailable } from '../../common/utils/user-lookup.util';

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
      where.user = {
        OR: [
          { username: { contains: search, mode: 'insensitive' } },
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      };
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
            where: { status: 'ACTIVE' },
            include: { section: true, academicYear: true },
            take: 1,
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
    const username = normalizeUsername(dto.username)!;
    const email = normalizeEmail(dto.email);

    await assertUsernameAndEmailAvailable(this.prisma, username, email);

    const studentRole = await this.prisma.role.findUnique({ where: { name: 'STUDENT' } });
    if (!studentRole) throw new BadRequestException('STUDENT role not configured');

    const passwordHash = await hashPassword(dto.password);
    const studentCode = dto.studentCode || `STU-${Date.now()}`;

    const existingCode = await this.prisma.student.findUnique({ where: { studentCode } });
    if (existingCode) throw new ConflictException('Student code already exists');

    await this.prisma.user.create({
      data: {
        username,
        email,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        roleId: studentRole.id,
        student: {
          create: {
            studentCode,
            dni: dto.dni,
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

    const student = await this.prisma.student.findUnique({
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

    return student;
  }

  async findOne(id: string) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
        enrollments: { include: { section: true, academicYear: true } },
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

    return this.prisma.studentParent.create({
      data: { studentId: id, parentId: dto.parentId, isPrimary: dto.isPrimary ?? false },
    });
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
}
