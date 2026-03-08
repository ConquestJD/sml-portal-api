import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export type ReportType =
  | 'students'
  | 'attendance'
  | 'grades'
  | 'enrollments'
  | 'teachers'
  | 'payments';

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  async generate(type: ReportType, filters: Record<string, any>) {
    switch (type) {
      case 'students':
        return this.studentsReport(filters);
      case 'attendance':
        return this.attendanceReport(filters);
      case 'grades':
        return this.gradesReport(filters);
      case 'enrollments':
        return this.enrollmentsReport(filters);
      case 'teachers':
        return this.teachersReport(filters);
      case 'payments':
        return this.paymentsReport(filters);
      default:
        throw new BadRequestException(`Unknown report type: ${type}`);
    }
  }

  private async studentsReport(filters: any) {
    // TODO: Generate PDF/Excel with student list; return presigned URL or stream
    const data = await this.prisma.student.findMany({
      where: { ...(filters.status && { status: filters.status }) },
      include: {
        user: { select: { firstName: true, lastName: true, email: true, phone: true } },
        enrollments: { where: { status: 'ACTIVE' }, include: { section: true, academicYear: true }, take: 1 },
      },
      orderBy: { user: { lastName: 'asc' } },
    });
    return { type: 'students', total: data.length, data, note: 'TODO: generate PDF/Excel and return presigned URL' };
  }

  private async attendanceReport(filters: any) {
    const where: any = {};
    if (filters.courseId) where.teacherAssignmentId = filters.courseId;
    if (filters.startDate && filters.endDate) {
      where.date = { gte: new Date(filters.startDate), lte: new Date(filters.endDate) };
    }
    const data = await this.prisma.attendance.findMany({
      where,
      include: {
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        teacherAssignment: { include: { course: true } },
      },
      orderBy: [{ date: 'desc' }, { student: { user: { lastName: 'asc' } } }],
    });
    return { type: 'attendance', total: data.length, data, note: 'TODO: generate PDF/Excel' };
  }

  private async gradesReport(filters: any) {
    const where: any = {};
    if (filters.periodId) where.periodId = filters.periodId;
    if (filters.courseId) where.teacherAssignmentId = filters.courseId;
    const data = await this.prisma.grade.findMany({
      where,
      include: {
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        period: true,
        teacherAssignment: { include: { course: true } },
      },
      orderBy: [{ period: { order: 'asc' } }, { student: { user: { lastName: 'asc' } } }],
    });
    return { type: 'grades', total: data.length, data, note: 'TODO: generate PDF/Excel' };
  }

  private async enrollmentsReport(filters: any) {
    const where: any = {};
    if (filters.academicYearId) where.academicYearId = filters.academicYearId;
    if (filters.status) where.status = filters.status;
    const data = await this.prisma.enrollment.findMany({
      where,
      include: {
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        section: true,
        academicYear: true,
      },
      orderBy: { enrolledAt: 'desc' },
    });
    return { type: 'enrollments', total: data.length, data };
  }

  private async teachersReport(_filters: any) {
    const data = await this.prisma.teacher.findMany({
      include: {
        user: { select: { firstName: true, lastName: true, email: true } },
        assignments: { where: { isActive: true }, include: { course: true } },
      },
    });
    return { type: 'teachers', total: data.length, data };
  }

  private async paymentsReport(filters: any) {
    const where: any = {};
    if (filters.status) where.status = filters.status;
    const data = await this.prisma.payment.findMany({
      where,
      include: { parent: { include: { user: { select: { firstName: true, lastName: true } } } } },
      orderBy: { dueDate: 'asc' },
    });
    return { type: 'payments', total: data.length, data };
  }
}
