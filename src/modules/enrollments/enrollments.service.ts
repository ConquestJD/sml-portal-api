import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { EnrollmentStatus } from '@prisma/client';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';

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
    const existing = await this.prisma.enrollment.findUnique({
      where: { studentId_sectionId_academicYearId: { studentId: dto.studentId, sectionId: dto.sectionId, academicYearId: dto.academicYearId } },
    });
    if (existing) throw new ConflictException('Student already enrolled in this section for this year');

    return this.prisma.enrollment.create({
      data: dto,
      include: { student: true, section: true, academicYear: true },
    });
  }

  async update(id: string, data: { status: EnrollmentStatus }) {
    const enrollment = await this.prisma.enrollment.findUnique({ where: { id } });
    if (!enrollment) throw new NotFoundException('Enrollment not found');
    return this.prisma.enrollment.update({ where: { id }, data });
  }
}
