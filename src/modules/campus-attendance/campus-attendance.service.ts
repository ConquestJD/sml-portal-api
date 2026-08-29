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

    return {
      date: this.formatDate(date),
      lateCutoff: this.cutoffLabel(),
      present,
      late,
      total: records.length,
      records: records.map((r) => ({
        id: r.id,
        status: r.status,
        scannedAt: r.scannedAt,
        student: this.presentStudent(r.student),
      })),
    };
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
