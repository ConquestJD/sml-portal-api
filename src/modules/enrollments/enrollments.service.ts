import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { EnrollmentStatus } from '@prisma/client';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { cancelFutureTuition, generateMonthlyTuition } from './tuition.util';

export class CreateEnrollmentDto {
  @ApiProperty() @IsString() studentId: string;
  @ApiProperty() @IsString() sectionId: string;
  @ApiProperty() @IsString() academicYearId: string;
}

export class QueryEnrollmentsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() grade?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() section?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() year?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() page?: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() pageSize?: number = 20;
}

@Injectable()
export class EnrollmentsService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryEnrollmentsDto) {
    const { page = 1, pageSize = 20, grade, section, year } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

    const where: any = {};
    if (grade) where.section = { grade };
    if (section) where.section = { ...where.section, name: section };
    if (year) where.academicYear = { name: year };

    const [data, total] = await Promise.all([
      this.prisma.enrollment.findMany({
        where,
        skip,
        take,
        include: {
          student: { include: { user: { select: { firstName: true, lastName: true, email: true } } } },
          section: true,
          academicYear: true,
        },
        orderBy: { enrolledAt: 'desc' },
      }),
      this.prisma.enrollment.count({ where }),
    ]);
    return { success: true, data, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async create(dto: CreateEnrollmentDto) {
    const [student, section, year] = await Promise.all([
      this.prisma.student.findUnique({ where: { id: dto.studentId } }),
      this.prisma.section.findUnique({ where: { id: dto.sectionId } }),
      this.prisma.academicYear.findUnique({ where: { id: dto.academicYearId } }),
    ]);
    if (!student) throw new NotFoundException('Student not found');
    if (!section) throw new NotFoundException('Section not found');
    if (!year) throw new NotFoundException('Academic year not found');

    const existing = await this.prisma.enrollment.findFirst({
      where: { studentId: dto.studentId, academicYearId: dto.academicYearId },
    });
    if (existing) {
      throw new ConflictException('El estudiante ya tiene una matrícula en este año lectivo');
    }

    const enrollment = await this.prisma.enrollment.create({
      data: { studentId: dto.studentId, sectionId: dto.sectionId, academicYearId: dto.academicYearId },
      include: { student: true, section: true, academicYear: true },
    });

    await this.prisma.student.update({
      where: { id: dto.studentId },
      data: {
        grade: section.grade,
        level: section.level ?? student.level,
        status: 'ACTIVE',
      },
    });

    await generateMonthlyTuition(this.prisma, {
      studentId: dto.studentId,
      academicYearId: dto.academicYearId,
      enrolledAt: enrollment.enrolledAt,
    });

    return enrollment;
  }

  async update(id: string, data: { status: EnrollmentStatus }) {
    const enrollment = await this.prisma.enrollment.findUnique({ where: { id } });
    if (!enrollment) throw new NotFoundException('Enrollment not found');

    if (data.status === EnrollmentStatus.WITHDRAWN && enrollment.status === EnrollmentStatus.ACTIVE) {
      const now = new Date();
      const updated = await this.prisma.enrollment.update({
        where: { id },
        data: { status: data.status, withdrawnAt: now },
        include: { student: true, section: true, academicYear: true },
      });
      await cancelFutureTuition(this.prisma, enrollment.studentId, now);
      return updated;
    }

    if (data.status === EnrollmentStatus.ACTIVE && enrollment.status !== EnrollmentStatus.ACTIVE) {
      const updated = await this.prisma.enrollment.update({
        where: { id },
        data: { status: data.status, withdrawnAt: null },
        include: { student: true, section: true, academicYear: true },
      });
      await generateMonthlyTuition(this.prisma, {
        studentId: enrollment.studentId,
        academicYearId: enrollment.academicYearId,
        enrolledAt: new Date(),
      });
      return updated;
    }

    return this.prisma.enrollment.update({
      where: { id },
      data: { status: data.status },
      include: { student: true, section: true, academicYear: true },
    });
  }
}
