import { Injectable, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PENSION_CATEGORY, monthTitle } from '../enrollments/tuition.util';

export type ReportType =
  | 'students'
  | 'attendance'
  | 'grades'
  | 'enrollments'
  | 'teachers'
  | 'payments';

export type ReportCell = string | number;

export interface ReportSummaryItem {
  label: string;
  value: ReportCell;
}

export interface ReportColumn {
  key: string;
  label: string;
}

export interface ReportGroup {
  title: string;
  rows: Record<string, ReportCell>[];
}

export interface ReportResult {
  type: ReportType;
  title: string;
  generatedAt: string;
  academicYear?: string;
  summary: ReportSummaryItem[];
  columns: ReportColumn[];
  groups: ReportGroup[];
}

export interface ReportFilters {
  academicYearId?: string;
  grade?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  periodId?: string;
}

const STUDENT_STATUS: Record<string, string> = {
  ACTIVE: 'Activo',
  INACTIVE: 'Inactivo',
  SUSPENDED: 'Suspendido',
  GRADUATED: 'Egresado',
  WITHDRAWN: 'Retirado',
};

const ENROLLMENT_STATUS: Record<string, string> = {
  ACTIVE: 'Matriculado',
  WITHDRAWN: 'Retiro anticipado',
  TRANSFERRED: 'Trasladado',
  COMPLETED: 'Culminado',
};

const PAYMENT_STATUS: Record<string, string> = {
  PAID: 'Pagado',
  PENDING: 'Pendiente',
  OVERDUE: 'Retraso',
  CANCELLED: 'Omitido',
};

const TEACHER_STATUS: Record<string, string> = {
  ACTIVE: 'Activo',
  INACTIVE: 'Inactivo',
  ON_LEAVE: 'De licencia',
};

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  async generate(type: ReportType, filters: ReportFilters = {}): Promise<ReportResult> {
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

  private async resolveYear(id?: string) {
    if (id) {
      const year = await this.prisma.academicYear.findUnique({ where: { id } });
      if (year) return year;
    }
    return (
      (await this.prisma.academicYear.findFirst({ where: { status: 'ACTIVE' } })) ??
      (await this.prisma.academicYear.findFirst({ orderBy: { startDate: 'desc' } }))
    );
  }

  private empty(type: ReportType, title: string, columns: ReportColumn[], academicYear?: string): ReportResult {
    return {
      type,
      title,
      generatedAt: new Date().toISOString(),
      academicYear,
      summary: [],
      columns,
      groups: [],
    };
  }

  private personName(user?: { firstName?: string | null; lastName?: string | null } | null): string {
    return `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || '—';
  }

  private formatDate(value?: Date | string | null): string {
    if (!value) return '—';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  private money(amount: number): string {
    return `S/ ${amount.toFixed(2)}`;
  }

  private groupBy(
    rows: Record<string, ReportCell>[],
    key: string,
    fallback = 'Sin grado',
  ): ReportGroup[] {
    const groups = new Map<string, Record<string, ReportCell>[]>();
    for (const row of rows) {
      const title = String(row[key] || fallback);
      const list = groups.get(title) ?? [];
      list.push(row);
      groups.set(title, list);
    }
    return Array.from(groups.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([title, groupRows]) => ({ title, rows: groupRows }));
  }

  private async studentsReport(filters: ReportFilters): Promise<ReportResult> {
    const year = await this.resolveYear(filters.academicYearId);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Alumno' },
      { key: 'username', label: 'Usuario' },
      { key: 'dni', label: 'DNI' },
      { key: 'phone', label: 'Teléfono' },
      { key: 'grade', label: 'Grado' },
      { key: 'enrolled', label: 'Matrícula' },
      { key: 'status', label: 'Estado' },
    ];
    if (!year) return this.empty('students', 'Estudiantes', columns);

    const status = this.enumOrUndefined(filters.status);
    const students = await this.prisma.student.findMany({
      where: {
        ...(status ? { status: status as never } : { status: { not: 'GRADUATED' } }),
      },
      include: {
        user: { select: { firstName: true, lastName: true, username: true, phone: true } },
        enrollments: {
          where: { academicYearId: year.id },
          include: { section: true },
          take: 1,
        },
      },
      orderBy: { user: { lastName: 'asc' } },
    });

    const rows = students
      .map((s) => {
        const enrollment = s.enrollments[0];
        const grade = enrollment?.section?.grade || s.grade || '';
        return {
          name: this.personName(s.user),
          username: s.user?.username || s.studentCode || '—',
          dni: s.dni || '—',
          phone: s.user?.phone || '—',
          grade,
          enrolled: enrollment?.status === 'ACTIVE' ? 'Sí' : enrollment ? ENROLLMENT_STATUS[enrollment.status] ?? 'No' : 'No',
          status: STUDENT_STATUS[s.status] ?? s.status,
        };
      })
      .filter((row) => !filters.grade || row.grade === filters.grade);

    const enrolled = rows.filter((r) => r.enrolled === 'Sí').length;
    const suspended = rows.filter((r) => r.status === 'Suspendido').length;
    const active = rows.filter((r) => r.status === 'Activo').length;

    return {
      type: 'students',
      title: `Estudiantes · ${year.name}`,
      generatedAt: new Date().toISOString(),
      academicYear: year.name,
      summary: [
        { label: 'Registrados', value: rows.length },
        { label: 'Activos', value: active },
        { label: `Matriculados ${year.name}`, value: enrolled },
        { label: 'Suspendidos', value: suspended },
      ],
      columns,
      groups: this.groupBy(rows, 'grade'),
    };
  }

  private async attendanceReport(filters: ReportFilters): Promise<ReportResult> {
    const year = await this.resolveYear(filters.academicYearId);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Alumno' },
      { key: 'grade', label: 'Grado' },
      { key: 'present', label: 'Presentes' },
      { key: 'late', label: 'Tardanzas' },
      { key: 'absent', label: 'Faltas' },
      { key: 'justified', label: 'Justificadas' },
      { key: 'rate', label: '% asistencia' },
    ];
    if (!year) return this.empty('attendance', 'Asistencia', columns);

    const start = filters.startDate ? new Date(filters.startDate) : year.startDate;
    const end = filters.endDate ? new Date(`${filters.endDate}T23:59:59`) : year.endDate;

    const marks = await this.prisma.attendance.findMany({
      where: {
        date: { gte: start, lte: end },
        teacherAssignment: {
          AND: [
            { OR: [{ academicYearId: year.id }, { section: { academicYearId: year.id } }] },
            ...(filters.grade ? [{ section: { grade: filters.grade } }] : []),
          ],
        },
      },
      include: {
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        teacherAssignment: { include: { section: true } },
      },
    });

    type Agg = {
      name: string;
      grade: string;
      present: number;
      late: number;
      absent: number;
      justified: number;
    };
    const byStudent = new Map<string, Agg>();
    for (const mark of marks) {
      const current = byStudent.get(mark.studentId) ?? {
        name: this.personName(mark.student.user),
        grade: mark.teacherAssignment.section?.grade || mark.student.grade || '',
        present: 0,
        late: 0,
        absent: 0,
        justified: 0,
      };
      if (mark.status === 'PRESENT') current.present += 1;
      else if (mark.status === 'LATE') current.late += 1;
      else if (mark.status === 'ABSENT') current.absent += 1;
      else if (mark.status === 'JUSTIFIED') current.justified += 1;
      byStudent.set(mark.studentId, current);
    }

    const rows = Array.from(byStudent.values())
      .filter((row) => !filters.grade || row.grade === filters.grade)
      .map((row) => {
        const total = row.present + row.late + row.absent + row.justified;
        const accounted = row.present + row.late + row.justified;
        const rate = total ? Math.round((accounted / total) * 1000) / 10 : 0;
        return {
          name: row.name,
          grade: row.grade,
          present: row.present,
          late: row.late,
          absent: row.absent,
          justified: row.justified,
          rate: `${rate} %`,
        };
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));

    const totals = rows.reduce(
      (acc, row) => {
        acc.present += Number(row.present);
        acc.late += Number(row.late);
        acc.absent += Number(row.absent);
        acc.justified += Number(row.justified);
        return acc;
      },
      { present: 0, late: 0, absent: 0, justified: 0 },
    );
    const markTotal = totals.present + totals.late + totals.absent + totals.justified;
    const overall = markTotal
      ? Math.round(((totals.present + totals.late + totals.justified) / markTotal) * 1000) / 10
      : 0;

    return {
      type: 'attendance',
      title: `Asistencia · ${year.name}`,
      generatedAt: new Date().toISOString(),
      academicYear: year.name,
      summary: [
        { label: 'Alumnos', value: rows.length },
        { label: '% asistencia', value: `${overall} %` },
        { label: 'Faltas', value: totals.absent },
        { label: 'Tardanzas', value: totals.late },
      ],
      columns,
      groups: this.groupBy(rows, 'grade'),
    };
  }

  private async gradesReport(filters: ReportFilters): Promise<ReportResult> {
    const year = await this.resolveYear(filters.academicYearId);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Alumno' },
      { key: 'grade', label: 'Grado' },
      { key: 'course', label: 'Curso' },
      { key: 'period', label: 'Periodo' },
      { key: 'score', label: 'Nota' },
    ];
    if (!year) return this.empty('grades', 'Calificaciones', columns);

    const where: Prisma.GradeWhereInput = {
      period: { academicYearId: year.id },
      ...(filters.periodId ? { periodId: filters.periodId } : {}),
      ...(filters.grade ? { teacherAssignment: { section: { grade: filters.grade } } } : {}),
    };

    const grades = await this.prisma.grade.findMany({
      where,
      include: {
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        period: true,
        teacherAssignment: { include: { course: true, section: true } },
      },
      orderBy: [{ period: { order: 'asc' } }, { student: { user: { lastName: 'asc' } } }],
    });

    const rows = grades.map((g) => ({
      name: this.personName(g.student.user),
      grade: g.teacherAssignment.section?.grade || g.student.grade || '',
      course: g.teacherAssignment.course?.name || '—',
      period: g.period?.name || '—',
      score: Number.isFinite(g.score) ? Math.round(g.score * 10) / 10 : '—',
    }));

    const numeric = rows.map((r) => Number(r.score)).filter((n) => Number.isFinite(n));
    const avg = numeric.length
      ? Math.round((numeric.reduce((a, b) => a + b, 0) / numeric.length) * 10) / 10
      : 0;
    const approved = numeric.filter((n) => n >= 11).length;

    return {
      type: 'grades',
      title: `Calificaciones · ${year.name}`,
      generatedAt: new Date().toISOString(),
      academicYear: year.name,
      summary: [
        { label: 'Notas', value: rows.length },
        { label: 'Promedio', value: avg || '—' },
        { label: 'Aprobadas', value: approved },
        { label: 'Desaprobadas', value: Math.max(numeric.length - approved, 0) },
      ],
      columns,
      groups: this.groupBy(rows, 'grade'),
    };
  }

  private async enrollmentsReport(filters: ReportFilters): Promise<ReportResult> {
    const year = await this.resolveYear(filters.academicYearId);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Alumno' },
      { key: 'grade', label: 'Grado' },
      { key: 'status', label: 'Estado' },
      { key: 'enrolledAt', label: 'Fecha' },
    ];
    if (!year) return this.empty('enrollments', 'Matrículas', columns);

    const status = this.enumOrUndefined(filters.status);
    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        academicYearId: year.id,
        ...(status ? { status: status as never } : {}),
        ...(filters.grade ? { section: { grade: filters.grade } } : {}),
      },
      include: {
        student: { include: { user: { select: { firstName: true, lastName: true } } } },
        section: true,
      },
      orderBy: { enrolledAt: 'desc' },
    });

    const rows = enrollments.map((e) => ({
      name: this.personName(e.student.user),
      grade: e.section?.grade || e.student.grade || '',
      status: ENROLLMENT_STATUS[e.status] ?? e.status,
      enrolledAt: this.formatDate(e.enrolledAt),
    }));

    const active = rows.filter((r) => r.status === 'Matriculado').length;
    const withdrawn = rows.filter((r) => r.status === 'Retiro anticipado').length;

    return {
      type: 'enrollments',
      title: `Matrículas · ${year.name}`,
      generatedAt: new Date().toISOString(),
      academicYear: year.name,
      summary: [
        { label: 'Registros', value: rows.length },
        { label: 'Matriculados', value: active },
        { label: 'Retiro anticipado', value: withdrawn },
        { label: 'Grados', value: new Set(rows.map((r) => r.grade).filter(Boolean)).size },
      ],
      columns,
      groups: this.groupBy(rows, 'grade'),
    };
  }

  private async teachersReport(filters: ReportFilters): Promise<ReportResult> {
    const year = await this.resolveYear(filters.academicYearId);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Docente' },
      { key: 'email', label: 'Correo' },
      { key: 'status', label: 'Estado' },
      { key: 'courses', label: 'Cursos' },
      { key: 'grades', label: 'Grados' },
      { key: 'students', label: 'Alumnos' },
    ];
    if (!year) return this.empty('teachers', 'Profesores', columns);

    const status = this.enumOrUndefined(filters.status);
    const teachers = await this.prisma.teacher.findMany({
      where: status ? { status: status as never } : { status: { not: 'INACTIVE' } },
      include: {
        user: { select: { firstName: true, lastName: true, email: true } },
        assignments: {
          where: {
            isActive: true,
            OR: [{ academicYearId: year.id }, { section: { academicYearId: year.id } }],
          },
          include: {
            course: true,
            section: { include: { _count: { select: { enrollments: true } } } },
          },
        },
      },
      orderBy: { user: { lastName: 'asc' } },
    });

    const rows = teachers
      .map((t) => {
        const assignments = filters.grade
          ? t.assignments.filter((a) => a.section?.grade === filters.grade)
          : t.assignments;
        const grades = Array.from(new Set(assignments.map((a) => a.section?.grade).filter(Boolean)));
        const students = assignments.reduce((sum, a) => sum + (a.section?._count?.enrollments ?? 0), 0);
        return {
          name: this.personName(t.user),
          email: t.user?.email || '—',
          status: TEACHER_STATUS[t.status] ?? t.status,
          courses: assignments.length,
          grades: grades.join(', ') || '—',
          students,
          gradeKey: grades[0] || 'Sin grado',
        };
      })
      .filter((row) => !filters.grade || row.grades.includes(filters.grade));

    const withLoad = rows.filter((r) => Number(r.courses) > 0).length;

    return {
      type: 'teachers',
      title: `Profesores · ${year.name}`,
      generatedAt: new Date().toISOString(),
      academicYear: year.name,
      summary: [
        { label: 'Docentes', value: rows.length },
        { label: 'Con carga', value: withLoad },
        { label: 'Cursos vigentes', value: rows.reduce((sum, r) => sum + Number(r.courses), 0) },
        { label: 'Alumnos a cargo', value: rows.reduce((sum, r) => sum + Number(r.students), 0) },
      ],
      columns,
      groups: [{
        title: year.name,
        rows: rows.map((row) => {
          const { gradeKey, ...rest } = row;
          void gradeKey;
          return rest;
        }),
      }],
    };
  }

  private async paymentsReport(filters: ReportFilters): Promise<ReportResult> {
    const year = await this.resolveYear(filters.academicYearId);
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Alumno' },
      { key: 'grade', label: 'Grado' },
      { key: 'month', label: 'Mes' },
      { key: 'amount', label: 'Monto' },
      { key: 'dueDate', label: 'Vencimiento' },
      { key: 'status', label: 'Estado' },
    ];
    if (!year) return this.empty('payments', 'Pensiones', columns);

    const status = this.enumOrUndefined(filters.status);
    const payments = await this.prisma.payment.findMany({
      where: {
        // Lo cobrado a alumnos ya eliminados se conserva sin nombre y sigue contando en el total.
        OR: [{ studentId: { not: null } }, { status: 'PAID' }],
        category: PENSION_CATEGORY,
        dueDate: { gte: year.startDate, lte: year.endDate },
        ...(status ? { status: status as never } : {}),
        ...(filters.grade
          ? {
              student: {
                enrollments: {
                  some: { academicYearId: year.id, section: { grade: filters.grade } },
                },
              },
            }
          : {}),
      },
      include: {
        student: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            enrollments: {
              where: { academicYearId: year.id },
              include: { section: true },
              take: 1,
            },
          },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { student: { user: { lastName: 'asc' } } }],
    });

    const rows = payments.map((p) => {
      const enrollment = p.student?.enrollments?.[0];
      return {
        name: p.student ? this.personName(p.student.user) : 'Alumno eliminado',
        grade: enrollment?.section?.grade || p.student?.grade || '',
        month: p.dueDate ? monthTitle(p.dueDate) : '—',
        amount: this.money(p.amount),
        amountValue: p.amount,
        dueDate: this.formatDate(p.dueDate),
        status: PAYMENT_STATUS[p.status] ?? p.status,
        statusKey: p.status,
      };
    });

    const sum = (key: string) =>
      rows.filter((r) => r.statusKey === key).reduce((acc, r) => acc + Number(r.amountValue), 0);

    const visible = rows.map(({ amountValue: _a, statusKey: _s, ...row }) => row);

    return {
      type: 'payments',
      title: `Pensiones · ${year.name}`,
      generatedAt: new Date().toISOString(),
      academicYear: year.name,
      summary: [
        { label: 'Cobrado', value: this.money(sum('PAID')) },
        { label: 'Pendiente', value: this.money(sum('PENDING')) },
        { label: 'Retraso', value: this.money(sum('OVERDUE')) },
        { label: 'Omitido', value: this.money(sum('CANCELLED')) },
      ],
      columns,
      groups: this.groupBy(visible, 'month', 'Sin mes'),
    };
  }

  private enumOrUndefined(value?: string): string | undefined {
    if (!value) return undefined;
    return value.toUpperCase();
  }
}
