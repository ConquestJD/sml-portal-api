import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { hashPassword } from '../../common/utils/password.util';
import { CreateTeacherDto, QueryTeachersDto } from './dto/create-teacher.dto';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { normalizeEmail } from '../../common/utils/username.util';
import { allocateUsernameFromEmail, assertUsernameAndEmailAvailable } from '../../common/utils/user-lookup.util';

@Injectable()
export class TeachersService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryTeachersDto) {
    const { page = 1, pageSize = 20, search, status } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

    const where: any = {};
    if (status) where.status = status;
    else where.status = { not: 'INACTIVE' };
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

    const [data, total] = await Promise.all([
      this.prisma.teacher.findMany({
        where,
        skip,
        take,
        include: {
          user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
          assignments: { where: { isActive: true }, include: { course: true, section: true } },
        },
        orderBy: { user: { lastName: 'asc' } },
      }),
      this.prisma.teacher.count({ where }),
    ]);

    return { success: true, data, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async create(dto: CreateTeacherDto) {
    const email = normalizeEmail(dto.email);
    if (!email) {
      throw new BadRequestException('El correo es obligatorio: es el usuario de acceso al portal.');
    }

    const dni = (dto.dni || '').replace(/\D/g, '');
    if (dni.length < 8) {
      throw new BadRequestException('El DNI es obligatorio y debe tener al menos 8 dígitos (también es la contraseña inicial).');
    }

    const teacherRole = await this.prisma.role.findUnique({ where: { name: 'TEACHER' } });
    if (!teacherRole) throw new BadRequestException('TEACHER role not configured');

    const username = await allocateUsernameFromEmail(this.prisma, email);
    await assertUsernameAndEmailAvailable(this.prisma, username, email);

    const teacherCode = dto.teacherCode || `TCH-${Date.now()}`;
    const existingCode = await this.prisma.teacher.findUnique({ where: { teacherCode } });
    if (existingCode) throw new ConflictException('Teacher code already exists');

    const passwordHash = await hashPassword(dni);
    await this.prisma.user.create({
      data: {
        username,
        email,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        roleId: teacherRole.id,
        teacher: {
          create: { teacherCode, specialty: dto.specialty, bio: dto.bio },
        },
      },
    });

    return this.prisma.teacher.findUnique({
      where: { teacherCode },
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
        assignments: { include: { course: true, section: true } },
      },
    });
  }

  async findOne(id: string) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true, avatarUrl: true } },
        assignments: { include: { course: true, section: true } },
      },
    });
    if (!teacher) throw new NotFoundException('Teacher not found');
    return teacher;
  }

  async update(id: string, dto: Partial<CreateTeacherDto>) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id } });
    if (!teacher) throw new NotFoundException('Teacher not found');

    const updated = await this.prisma.teacher.update({
      where: { id },
      data: {
        ...(dto.specialty !== undefined && { specialty: dto.specialty }),
        ...(dto.bio !== undefined && { bio: dto.bio }),
      },
    });

    if (dto.firstName || dto.lastName || dto.phone !== undefined || dto.email) {
      const email = dto.email ? normalizeEmail(dto.email) : undefined;
      if (email) {
        const taken = await this.prisma.user.findFirst({
          where: { email, NOT: { id: teacher.userId } },
        });
        if (taken) throw new ConflictException('Email already registered');
      }
      await this.prisma.user.update({
        where: { id: teacher.userId },
        data: {
          ...(dto.firstName && { firstName: dto.firstName }),
          ...(dto.lastName && { lastName: dto.lastName }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
          ...(email && { email }),
        },
      });
    }
    return updated;
  }

  async getActiveCourses(id: string) {
    return this.prisma.teacherAssignment.findMany({
      where: { teacherId: id, isActive: true },
      include: { course: true, section: true },
    });
  }

  async getCourseHistory(id: string) {
    return this.prisma.teacherAssignment.findMany({
      where: { teacherId: id },
      include: { course: true, section: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async remove(id: string) {
    const teacher = await this.findOne(id);

    await this.prisma.$transaction([
      this.prisma.teacherAssignment.updateMany({
        where: { teacherId: id },
        data: { isActive: false },
      }),
      this.prisma.teacher.update({
        where: { id },
        data: { status: 'INACTIVE' },
      }),
      this.prisma.user.update({
        where: { id: teacher.userId },
        data: { status: 'INACTIVE' },
      }),
    ]);

    return { message: 'Teacher deactivated' };
  }

  async assignCourse(id: string, body: { courseId: string; sectionId: string; academicYearId?: string }) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id } });
    if (!teacher) throw new NotFoundException('Teacher not found');

    return this.prisma.teacherAssignment.create({
      data: {
        teacherId: id,
        courseId: body.courseId,
        sectionId: body.sectionId,
        academicYearId: body.academicYearId,
        isActive: true,
      },
      include: { course: true, section: true },
    });
  }

  async removeAssignment(teacherId: string, courseId: string) {
    const assignment = await this.prisma.teacherAssignment.findFirst({
      where: { teacherId, courseId, isActive: true },
    });
    if (!assignment) throw new NotFoundException('Assignment not found');

    return this.prisma.teacherAssignment.update({
      where: { id: assignment.id },
      data: { isActive: false },
    });
  }
}
