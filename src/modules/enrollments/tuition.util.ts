import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const MONTHLY_TUITION_AMOUNT = Number(process.env.MONTHLY_TUITION_AMOUNT || 250);
export const PENSION_CATEGORY = 'pension';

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
): Promise<number> {
  const year = await prisma.academicYear.findUnique({ where: { id: opts.academicYearId } });
  if (!year) return 0;

  const parentLink = await prisma.studentParent.findFirst({
    where: { studentId: opts.studentId },
    orderBy: { isPrimary: 'desc' },
  });

  const billingStart = opts.enrolledAt > year.startDate ? opts.enrolledAt : year.startDate;
  const months = monthStartsInclusive(billingStart, year.endDate);
  const today = startOfToday();
  let created = 0;

  for (const monthStart of months) {
    const dueDate = pensionDueDate(monthStart);
    const existing = await prisma.payment.findFirst({
      where: {
        studentId: opts.studentId,
        category: PENSION_CATEGORY,
        dueDate,
      },
    });

    if (existing) {
      if (existing.status === PaymentStatus.CANCELLED) {
        await prisma.payment.update({
          where: { id: existing.id },
          data: {
            status: dueDate < today ? PaymentStatus.OVERDUE : PaymentStatus.PENDING,
            parentId: existing.parentId ?? parentLink?.parentId ?? undefined,
          },
        });
      }
      continue;
    }

    await prisma.payment.create({
      data: {
        studentId: opts.studentId,
        parentId: parentLink?.parentId ?? null,
        amount: MONTHLY_TUITION_AMOUNT,
        currency: 'PEN',
        category: PENSION_CATEGORY,
        description: pensionLabel(monthStart),
        dueDate,
        status: dueDate < today ? PaymentStatus.OVERDUE : PaymentStatus.PENDING,
      },
    });
    created += 1;
  }

  return created;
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
