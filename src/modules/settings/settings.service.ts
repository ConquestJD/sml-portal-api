import { BadRequestException, Injectable } from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PENSION_CATEGORY, resolveMonthlyTuitionAmount } from '../enrollments/tuition.util';

export const TUITION_AMOUNT_KEY = 'tuition.monthlyAmount';

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async get() {
    const monthlyTuitionAmount = await resolveMonthlyTuitionAmount(this.prisma);
    return { monthlyTuitionAmount };
  }

  async update(dto: { monthlyTuitionAmount?: number; applyToPending?: boolean }) {
    const amount = Number(dto.monthlyTuitionAmount);
    if (!Number.isFinite(amount) || amount < 1) {
      throw new BadRequestException('El monto mensual debe ser al menos S/ 1.');
    }
    const rounded = Math.round(amount * 100) / 100;

    await this.prisma.appSetting.upsert({
      where: { key: TUITION_AMOUNT_KEY },
      create: { key: TUITION_AMOUNT_KEY, value: String(rounded) },
      update: { value: String(rounded) },
    });

    let updatedPending = 0;
    if (dto.applyToPending) {
      const year = await this.prisma.academicYear.findFirst({
        where: { status: 'ACTIVE' },
        orderBy: { startDate: 'desc' },
      });
      if (year) {
        const result = await this.prisma.payment.updateMany({
          where: {
            category: PENSION_CATEGORY,
            studentId: { not: null },
            status: { in: [PaymentStatus.PENDING, PaymentStatus.OVERDUE] },
            dueDate: { gte: year.startDate, lte: year.endDate },
          },
          data: { amount: rounded },
        });
        updatedPending = result.count;
      }
    }

    return { monthlyTuitionAmount: rounded, updatedPending };
  }
}
