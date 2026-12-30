import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class CreateTeacherAssignmentDto {
  @ApiProperty() @IsString() teacherId: string;
  @ApiProperty() @IsString() courseId: string;
  @ApiProperty() @IsString() sectionId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() academicYearId?: string;
}

export class UpdateTeacherAssignmentDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() academicYearId?: string;
}

@Injectable()
export class TeacherAssignmentsService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    return this.prisma.teacherAssignment.findMany({
      include: {
        teacher: { include: { user: { select: { firstName: true, lastName: true, email: true } } } },
        course: true,
        section: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(dto: CreateTeacherAssignmentDto) {
    return this.prisma.teacherAssignment.create({
      data: {
        teacherId: dto.teacherId,
        courseId: dto.courseId,
        sectionId: dto.sectionId,
        academicYearId: dto.academicYearId,
      },
      include: { teacher: true, course: true, section: true },
    });
  }

  async update(id: string, dto: UpdateTeacherAssignmentDto) {
    const assignment = await this.prisma.teacherAssignment.findUnique({ where: { id } });
    if (!assignment) throw new NotFoundException('Assignment not found');
    return this.prisma.teacherAssignment.update({
      where: { id },
      data: { isActive: dto.isActive, academicYearId: dto.academicYearId },
      include: { teacher: true, course: true, section: true },
    });
  }

  async remove(id: string) {
    const assignment = await this.prisma.teacherAssignment.findUnique({ where: { id } });
    if (!assignment) throw new NotFoundException('Assignment not found');
    await this.prisma.teacherAssignment.delete({ where: { id } });
    return { message: 'Assignment removed' };
  }
}
