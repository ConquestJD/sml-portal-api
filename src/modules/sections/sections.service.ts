import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateSectionDto {
  @ApiProperty({ example: 'A' }) @IsString() name: string;
  @ApiProperty({ example: '1ro Primaria' }) @IsString() grade: string;
  @ApiPropertyOptional() @IsOptional() @IsString() level?: string;
  @ApiProperty() @IsString() academicYearId: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() capacity?: number;
}

@Injectable()
export class SectionsService {
  constructor(private prisma: PrismaService) {}

  async findAll(academicYearId?: string) {
    return this.prisma.section.findMany({
      where: academicYearId ? { academicYearId } : undefined,
      include: { academicYear: true, _count: { select: { enrollments: true } } },
      orderBy: [{ grade: 'asc' }, { name: 'asc' }],
    });
  }

  async create(dto: CreateSectionDto) {
    return this.prisma.section.create({ data: dto });
  }

  async update(id: string, dto: Partial<CreateSectionDto>) {
    const section = await this.prisma.section.findUnique({ where: { id } });
    if (!section) throw new NotFoundException('Section not found');
    return this.prisma.section.update({ where: { id }, data: dto });
  }
}
