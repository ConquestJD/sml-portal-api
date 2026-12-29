import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { QueryCoursesDto } from './dto/query-courses.dto';
import { ScheduleSlotDto } from './dto/schedule-slot.dto';

@Injectable()
export class CoursesService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryCoursesDto) {
    const { page = 1, pageSize = 20, grade, level, status } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

    const where: Prisma.CourseWhereInput = {};
    if (grade) where.grade = grade;
    if (level) where.level = level;
    if (status) where.status = status;
    else where.status = { not: 'ARCHIVED' };

    const [data, total] = await Promise.all([
      this.prisma.course.findMany({ where, skip, take, orderBy: { name: 'asc' } }),
      this.prisma.course.count({ where }),
    ]);

    return {
      success: true,
      data,
      meta: buildPaginationMeta(total, Number(page), Number(pageSize)),
    };
  }

  async create(dto: CreateCourseDto) {
    const existing = await this.prisma.course.findUnique({ where: { code: dto.code } });
    if (existing) throw new ConflictException('Course code already exists');

    const data: Prisma.CourseCreateInput = {
      name: dto.name,
      code: dto.code,
      description: dto.description,
      grade: dto.grade,
      level: dto.level,
      hours: dto.hours,
      status: dto.status,
      color: dto.color,
      schedule: this.toSchedulePayload(dto.schedule),
    };

    return this.prisma.course.create({ data });
  }

  async findOne(id: string) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: {
        assignments: {
          include: {
            teacher: {
              include: {
                user: { select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } },
              },
            },
            section: true,
          },
        },
        units: true,
      },
    });
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  async update(id: string, dto: UpdateCourseDto) {
    await this.findOne(id);

    const data: Prisma.CourseUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.code !== undefined) data.code = dto.code;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.grade !== undefined) data.grade = dto.grade;
    if (dto.level !== undefined) data.level = dto.level;
    if (dto.hours !== undefined) data.hours = dto.hours;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.color !== undefined) data.color = dto.color;
    if (dto.schedule !== undefined) data.schedule = this.toSchedulePayload(dto.schedule);

    return this.prisma.course.update({ where: { id }, data });
  }

  async remove(id: string) {
    const course = await this.findOne(id);
    const archivedCode = `${course.code}__arch_${Date.now().toString(36)}`;

    await this.prisma.$transaction([
      this.prisma.teacherAssignment.updateMany({
        where: { courseId: id },
        data: { isActive: false },
      }),
      this.prisma.course.update({
        where: { id },
        data: { status: 'ARCHIVED', code: archivedCode },
      }),
    ]);

    return { message: 'Course archived' };
  }

  private toSchedulePayload(
    schedule: ScheduleSlotDto[] | undefined,
  ): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
    if (schedule === undefined) return undefined;
    if (schedule === null) return Prisma.JsonNull;
    return schedule.map((s) => ({
      day: s.day,
      startTime: s.startTime,
      endTime: s.endTime,
    })) as unknown as Prisma.InputJsonValue;
  }
}
