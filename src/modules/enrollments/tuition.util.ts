import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const MONTHLY_TUITION_AMOUNT = Number(process.env.MONTHLY_TUITION_AMOUNT || 250);
export const PENSION_CATEGORY = 'pension';
export const TUITION_AMOUNT_KEY = 'tuition.monthlyAmount';

export async function resolveMonthlyTuitionAmount(prisma: PrismaService): Promise<number> {
  const row = await prisma.appSetting.findUnique({ where: { key: TUITION_AMOUNT_KEY } });
  const n = row ? Number(row.value) : MONTHLY_TUITION_AMOUNT;
  return Number.isFinite(n) && n >= 1 ? Math.round(n * 100) / 100 : 250;
}

/** Actualiza cuotas de pensión pendientes o en retraso. Las ya pagadas no se tocan. */
export async function applyOpenTuitionAmount(
  prisma: PrismaService,
  amount: number,
  studentIds?: string[],
): Promise<number> {
  const result = await prisma.payment.updateMany({
    where: {
      category: PENSION_CATEGORY,
      status: { in: [PaymentStatus.PENDING, PaymentStatus.OVERDUE] },
      ...(studentIds?.length
        ? { studentId: { in: studentIds } }
        : { studentId: { not: null } }),
    },
    data: { amount },
  });
  return result.count;
}

const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function monthStartsInclusive(from: Date, to: Date): Date[] {
  const start = new Date(from.getFullYear(), from.getMonth(), 1);
  const end = new Date(to.getFullYear(), to.getMonth(), 1);
  const months: Date[] = [];
  const cursor = new Date(start);
  while (cursor.getTime() <= end.getTime()) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return months;
}

export function pensionDueDate(monthStart: Date): Date {
  return new Date(monthStart.getFullYear(), monthStart.getMonth(), 5, 12, 0, 0);
}

export function pensionLabel(monthStart: Date): string {
  return `Pensión ${MONTH_NAMES[monthStart.getMonth()]} ${monthStart.getFullYear()}`;
}

export function startOfToday(): Date {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

export async function generateMonthlyTuition(
  prisma: PrismaService,
  opts: { studentId: string; academicYearId: string; enrolledAt: Date },
): Promise<void> {
  await ensureMonthlyTuitionForStudents(prisma, [opts]);
}

export async function cancelFutureTuition(
  prisma: PrismaService,
  studentId: string,
  asOf: Date,
): Promise<number> {
  const nextMonth = new Date(asOf.getFullYear(), asOf.getMonth() + 1, 1);
  const result = await prisma.payment.updateMany({
    where: {
      studentId,
      category: PENSION_CATEGORY,
      status: { in: [PaymentStatus.PENDING, PaymentStatus.OVERDUE] },
      dueDate: { gte: nextMonth },
    },
    data: { status: PaymentStatus.CANCELLED },
  });
  return result.count;
}

export async function refreshOverdueTuition(prisma: PrismaService, studentId?: string) {
  const where: Prisma.PaymentWhereInput = {
    category: PENSION_CATEGORY,
    status: PaymentStatus.PENDING,
    dueDate: { lt: startOfToday() },
    ...(studentId ? { studentId } : {}),
  };
  await prisma.payment.updateMany({ where, data: { status: PaymentStatus.OVERDUE } });
}

export function monthKey(studentId: string, date: Date): string {
  return `${studentId}|${date.getFullYear()}-${date.getMonth()}`;
}

export function monthTitle(date: Date): string {
  const name = MONTH_NAMES[date.getMonth()] ?? '';
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${date.getFullYear()}`;
}

export type TuitionSummary = {
  overdueCount: number;
  overdueMonths: string[];
  currentMonthStatus: 'PAID' | 'PENDING' | 'OVERDUE' | 'CANCELLED' | 'NONE';
  currentMonth: string;
};

export function summarizeTuition(
  payments: Array<{ status: PaymentStatus; dueDate: Date | null }>,
  now = new Date(),
): TuitionSummary {
  const overdue = payments.filter((p) => p.status === PaymentStatus.OVERDUE && p.dueDate);
  const current = payments.find(
    (p) => p.dueDate && p.dueDate.getFullYear() === now.getFullYear() && p.dueDate.getMonth() === now.getMonth(),
  );
  return {
    overdueCount: overdue.length,
    overdueMonths: overdue
      .sort((a, b) => (a.dueDate!.getTime() - b.dueDate!.getTime()))
      .map((p) => monthTitle(p.dueDate!)),
    currentMonthStatus: current?.status ?? 'NONE',
    currentMonth: monthTitle(new Date(now.getFullYear(), now.getMonth(), 1)),
  };
}

export async function ensureMonthlyTuitionForStudents(
  prisma: PrismaService,
  enrollments: Array<{ studentId: string; academicYearId: string; enrolledAt: Date }>,
): Promise<void> {
  if (!enrollments.length) return;

  const yearIds = [...new Set(enrollments.map((e) => e.academicYearId))];
  const years = await prisma.academicYear.findMany({ where: { id: { in: yearIds } } });
  const yearMap = new Map(years.map((y) => [y.id, y]));

  const studentIds = [...new Set(enrollments.map((e) => e.studentId))];
  const [existing, parentLinks] = await Promise.all([
    prisma.payment.findMany({
      where: { studentId: { in: studentIds }, category: PENSION_CATEGORY },
      select: { id: true, studentId: true, dueDate: true, status: true },
    }),
    prisma.studentParent.findMany({
      where: { studentId: { in: studentIds } },
      orderBy: { isPrimary: 'desc' },
    }),
  ]);

  const existingByMonth = new Map(existing.filter((p) => p.dueDate).map((p) => [monthKey(p.studentId, p.dueDate!), p]));
  const parentByStudent = new Map<string, string>();
  for (const link of parentLinks) {
    if (!parentByStudent.has(link.studentId)) parentByStudent.set(link.studentId, link.parentId);
  }

  const today = startOfToday();
  const amount = await resolveMonthlyTuitionAmount(prisma);
  const toCreate: Prisma.PaymentCreateManyInput[] = [];

  for (const enrollment of enrollments) {
    const year = yearMap.get(enrollment.academicYearId);
    if (!year) continue;
    for (const monthStart of monthStartsInclusive(year.startDate, year.endDate)) {
      const dueDate = pensionDueDate(monthStart);
      const found = existingByMonth.get(monthKey(enrollment.studentId, dueDate));
      if (found) continue;
      toCreate.push({
        studentId: enrollment.studentId,
        parentId: parentByStudent.get(enrollment.studentId) ?? null,
        amount,
        currency: 'PEN',
        category: PENSION_CATEGORY,
        description: pensionLabel(monthStart),
        dueDate,
        status: dueDate < today ? PaymentStatus.OVERDUE : PaymentStatus.PENDING,
      });
    }
  }

  if (toCreate.length) await prisma.payment.createMany({ data: toCreate });
  await applyOpenTuitionAmount(prisma, amount, studentIds);
  await refreshOverdueTuition(prisma);
}
