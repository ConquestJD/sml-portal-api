import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional, IsString, MinLength } from 'class-validator';
import { CourseStatus } from '@prisma/client';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';

export class CreateCourseDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() code: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() grade?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() level?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() hours?: number;
}

export class QueryCoursesDto {
  @ApiPropertyOptional() @IsOptional() @IsString() grade?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() level?: string;
  @ApiPropertyOptional({ enum: CourseStatus }) @IsOptional() @IsEnum(CourseStatus) status?: CourseStatus;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() page?: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() pageSize?: number = 20;
}

@Injectable()
export class CoursesService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryCoursesDto) {
    const { page = 1, pageSize = 20, grade, level, status } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

    const where: any = {};
    if (grade) where.grade = grade;
    if (level) where.level = level;
    if (status) where.status = status;

    const [data, total] = await Promise.all([
      this.prisma.course.findMany({ where, skip, take, orderBy: { name: 'asc' } }),
      this.prisma.course.count({ where }),
    ]);
    return { success: true, data, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async create(dto: CreateCourseDto) {
    const existing = await this.prisma.course.findUnique({ where: { code: dto.code } });
    if (existing) throw new ConflictException('Course code already exists');
    return this.prisma.course.create({ data: dto });
  }

  async findOne(id: string) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: { assignments: { include: { teacher: { include: { user: true } }, section: true } }, units: true },
    });
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  async update(id: string, dto: Partial<CreateCourseDto>) {
    await this.findOne(id);
    return this.prisma.course.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.prisma.course.update({ where: { id }, data: { status: 'ARCHIVED' } });
    return { message: 'Course archived' };
  }
}
