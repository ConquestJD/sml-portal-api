import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';
import { AcademicYearStatus } from '@prisma/client';
import { saveAcademicYear } from '../auth/ensure-academic-year';

export class CreateAcademicYearDto {
  @ApiProperty({ example: '2025' }) @IsString() name: string;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiProperty() @IsDateString() endDate: string;
  @ApiPropertyOptional({ enum: AcademicYearStatus }) @IsOptional() @IsEnum(AcademicYearStatus) status?: AcademicYearStatus;
}

export class UpdateAcademicYearDto extends PartialType(CreateAcademicYearDto) {}

@Injectable()
export class AcademicYearsService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    return this.prisma.academicYear.findMany({
      include: { _count: { select: { periods: true, enrollments: true } } },
      orderBy: { startDate: 'desc' },
    });
  }

  async create(dto: CreateAcademicYearDto) {
    return saveAcademicYear(this.prisma, (tx) =>
      tx.academicYear.create({
        data: {
          name: dto.name,
          startDate: new Date(dto.startDate),
          endDate: new Date(dto.endDate),
          status: dto.status,
        },
      }),
    );
  }

  async update(id: string, dto: UpdateAcademicYearDto) {
    const ay = await this.prisma.academicYear.findUnique({ where: { id } });
    if (!ay) throw new NotFoundException('Academic year not found');
    return saveAcademicYear(this.prisma, (tx) =>
      tx.academicYear.update({
        where: { id },
        data: {
          ...(dto.name && { name: dto.name }),
          ...(dto.startDate && { startDate: new Date(dto.startDate) }),
          ...(dto.endDate && { endDate: new Date(dto.endDate) }),
          ...(dto.status && { status: dto.status }),
        },
      }),
    );
  }

  async getPeriods(id: string) {
    const ay = await this.prisma.academicYear.findUnique({ where: { id } });
    if (!ay) throw new NotFoundException('Academic year not found');
    return this.prisma.period.findMany({
      where: { academicYearId: id },
      orderBy: { order: 'asc' },
    });
  }
}
