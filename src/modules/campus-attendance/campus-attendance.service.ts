import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CampusAttendanceStatus } from '@prisma/client';

const LIMA = 'America/Lima';
/** Hora de corte en Lima: a partir de esta hora el ingreso es tardanza. */
const LATE_CUTOFF = { hour: 8, minute: 10 };

@Injectable()
export class CampusAttendanceService {
  constructor(private prisma: PrismaService) {}

  async scan(rawCode: string, source = 'zkb209') {
    const code = this.normalizeCode(rawCode);
    if (!code) throw new BadRequestException('Código vacío');

    const student = await this.findStudentByCode(code);
    if (!student) {
      throw new NotFoundException('No hay un alumno con ese código');
    }
    if (student.status !== 'ACTIVE' || student.user.status !== 'ACTIVE') {
      throw new BadRequestException('La cuenta de este alumno no está activa');
    }

    const { date, scannedAt, status } = this.limaStamp();

    const existing = await this.prisma.campusAttendance.findUnique({
      where: { studentId_date: { studentId: student.id, date } },
    });

    const record =
      existing ??
      (await this.prisma.campusAttendance.create({
        data: {
          studentId: student.id,
          date,
          scannedAt,
          status,
          source,
        },
      }));

    return {
      duplicate: !!existing,
      status: record.status,
      scannedAt: record.scannedAt,
      lateCutoff: this.cutoffLabel(),
      student: this.presentStudent(student),
    };
  }

  async listByDate(dateRaw?: string) {
    const date = dateRaw ? this.parseDate(dateRaw) : this.limaStamp().date;
    const records = await this.prisma.campusAttendance.findMany({
      where: { date },
      orderBy: { scannedAt: 'desc' },
      include: {
        student: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
                avatarUrl: true,
                status: true,
              },
            },
            enrollments: {
              where: { status: 'ACTIVE' },
              take: 1,
              orderBy: { enrolledAt: 'desc' },
              include: { section: { select: { grade: true, level: true } } },
            },
          },
        },
      },
    });

    const present = records.filter((r) => r.status === 'PRESENT').length;
    const late = records.filter((r) => r.status === 'LATE').length;
    const mapped = records.map((r) => ({
      id: r.id,
      status: r.status as 'PRESENT' | 'LATE',
      scannedAt: r.scannedAt,
      student: this.presentStudent(r.student),
    }));

    const roster = await this.buildRoster(mapped);

    return {
      date: this.formatDate(date),
      lateCutoff: this.cutoffLabel(),
      present,
      late,
      total: records.length,
      expected: roster.length,
      absent: roster.filter((r) => r.status === 'ABSENT').length,
      records: mapped,
      roster,
    };
  }

  private async buildRoster(
    records: Array<{
      id: string;
      status: 'PRESENT' | 'LATE';
      scannedAt: Date;
      student: ReturnType<CampusAttendanceService['presentStudent']>;
    }>,
  ) {
    const year = await this.prisma.academicYear.findFirst({
      where: { status: 'ACTIVE' },
      orderBy: { startDate: 'desc' },
    });

    const enrollments = year
      ? await this.prisma.enrollment.findMany({
          where: { academicYearId: year.id, status: 'ACTIVE' },
          include: {
            section: { select: { grade: true, level: true } },
            student: {
              include: {
                user: {
                  select: {
                    firstName: true,
                    lastName: true,
                    avatarUrl: true,
                    status: true,
                  },
                },
              },
            },
          },
        })
      : [];

    const byStudent = new Map(records.map((r) => [r.student.id, r]));
    const seen = new Set<string>();
    const roster: Array<{
      id: string;
      status: 'PRESENT' | 'LATE' | 'ABSENT';
      scannedAt: Date | null;
      student: ReturnType<CampusAttendanceService['presentStudent']>;
    }> = [];

    for (const en of enrollments) {
      if (seen.has(en.studentId) || en.student.status !== 'ACTIVE') continue;
      seen.add(en.studentId);
      const rec = byStudent.get(en.studentId);
      const student = this.presentStudent({
        ...en.student,
        grade: en.student.grade || en.section?.grade || '',
        level: en.student.level || en.section?.level || '',
        enrollments: [{ section: en.section }],
      });
      roster.push({
        id: rec?.id ?? `absent-${en.studentId}`,
        status: rec?.status ?? 'ABSENT',
        scannedAt: rec?.scannedAt ?? null,
        student,
      });
    }

    for (const rec of records) {
      if (seen.has(rec.student.id)) continue;
      seen.add(rec.student.id);
      roster.push({
        id: rec.id,
        status: rec.status,
        scannedAt: rec.scannedAt,
        student: rec.student,
      });
    }

    roster.sort((a, b) => a.student.fullName.localeCompare(b.student.fullName, 'es'));
    return roster;
  }

  private findStudentByCode(code: string) {
    return this.prisma.student.findFirst({
      where: {
        OR: [
          { studentCode: { equals: code, mode: 'insensitive' } },
          { user: { username: { equals: code, mode: 'insensitive' } } },
        ],
      },
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            avatarUrl: true,
            status: true,
          },
        },
        enrollments: {
          where: { status: 'ACTIVE' },
          take: 1,
          orderBy: { enrolledAt: 'desc' },
          include: { section: { select: { grade: true, level: true } } },
        },
      },
    });
  }

  private presentStudent(student: {
    id: string;
    studentCode: string;
    grade: string | null;
    level: string | null;
    user: { firstName: string; lastName: string; avatarUrl: string | null; status: string };
    enrollments?: Array<{ section?: { grade: string; level: string | null } | null }>;
  }) {
    const firstName = student.user.firstName ?? '';
    const lastName = student.user.lastName ?? '';
    const en = student.enrollments?.[0];
    return {
      id: student.id,
      studentCode: student.studentCode,
      firstName,
      lastName,
      fullName: `${firstName} ${lastName}`.trim(),
      grade: student.grade || en?.section?.grade || '',
      level: student.level || en?.section?.level || '',
      photoUrl: student.user.avatarUrl ?? null,
    };
  }

  private normalizeCode(raw: string): string {
    return String(raw ?? '')
      .replace(/[\u0000-\u001F]/g, '')
      .trim();
  }

  private limaStamp(): { date: Date; scannedAt: Date; status: CampusAttendanceStatus } {
    const scannedAt = new Date();
    const parts = this.limaParts(scannedAt);
    const date = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00.000Z`);
    const minutes = parts.hour * 60 + parts.minute;
    const cutoff = LATE_CUTOFF.hour * 60 + LATE_CUTOFF.minute;
    const status: CampusAttendanceStatus = minutes >= cutoff ? 'LATE' : 'PRESENT';
    return { date, scannedAt, status };
  }

  private limaParts(now: Date) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: LIMA,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const map: Record<string, string> = {};
    for (const part of fmt.formatToParts(now)) {
      if (part.type !== 'literal') map[part.type] = part.value;
    }
    return {
      year: map['year'],
      month: map['month'],
      day: map['day'],
      hour: Number(map['hour']),
      minute: Number(map['minute']),
    };
  }

  private parseDate(raw: string): Date {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    if (!m) throw new BadRequestException('Fecha inválida. Usa YYYY-MM-DD');
    return new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  }

  private formatDate(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private cutoffLabel(): string {
    const h = String(LATE_CUTOFF.hour).padStart(2, '0');
    const m = String(LATE_CUTOFF.minute).padStart(2, '0');
    return `${h}:${m}`;
  }
}
