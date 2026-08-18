import { BadRequestException, Injectable } from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PENSION_CATEGORY, resolveMonthlyTuitionAmount } from '../enrollments/tuition.util';

export const TUITION_AMOUNT_KEY = 'tuition.monthlyAmount';
export const SUBJECTS_KEY = 'catalog.subjects';

export interface CatalogSubject {
  id: string;
  name: string;
  codePrefix: string;
  color: string;
  coverKey: string;
  levels: string[];
}

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async get() {
    const [monthlyTuitionAmount, subjects] = await Promise.all([
      resolveMonthlyTuitionAmount(this.prisma),
      this.readSubjects(),
    ]);
    return { monthlyTuitionAmount, subjects };
  }

  async update(dto: {
    monthlyTuitionAmount?: number;
    applyToPending?: boolean;
    subjects?: Partial<CatalogSubject>[];
  }) {
    if (dto.monthlyTuitionAmount === undefined && dto.subjects === undefined) {
      throw new BadRequestException('Indica el monto de pensión o el catálogo de materias.');
    }

    let monthlyTuitionAmount = await resolveMonthlyTuitionAmount(this.prisma);
    let updatedPending = 0;

    if (dto.monthlyTuitionAmount !== undefined) {
      const amount = Number(dto.monthlyTuitionAmount);
      if (!Number.isFinite(amount) || amount < 1) {
        throw new BadRequestException('El monto mensual debe ser al menos S/ 1.');
      }
      monthlyTuitionAmount = Math.round(amount * 100) / 100;
      await this.prisma.appSetting.upsert({
        where: { key: TUITION_AMOUNT_KEY },
        create: { key: TUITION_AMOUNT_KEY, value: String(monthlyTuitionAmount) },
        update: { value: String(monthlyTuitionAmount) },
      });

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
            data: { amount: monthlyTuitionAmount },
          });
          updatedPending = result.count;
        }
      }
    }

    let subjects = await this.readSubjects();
    if (dto.subjects) {
      subjects = this.normalizeSubjects(dto.subjects);
      await this.prisma.appSetting.upsert({
        where: { key: SUBJECTS_KEY },
        create: { key: SUBJECTS_KEY, value: JSON.stringify(subjects) },
        update: { value: JSON.stringify(subjects) },
      });
    }

    return { monthlyTuitionAmount, subjects, updatedPending };
  }

  private async readSubjects(): Promise<CatalogSubject[]> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: SUBJECTS_KEY } });
    if (!row?.value) return [];
    try {
      const parsed = JSON.parse(row.value);
      return Array.isArray(parsed) ? this.normalizeSubjects(parsed) : [];
    } catch {
      return [];
    }
  }

  private normalizeSubjects(raw: Partial<CatalogSubject>[]): CatalogSubject[] {
    const seen = new Set<string>();
    const list: CatalogSubject[] = [];
    for (const item of raw ?? []) {
      const name = String(item?.name ?? '').trim();
      if (!name) continue;
      const id = String(item?.id ?? '').trim() || this.slug(name);
      if (seen.has(id)) continue;
      seen.add(id);
      const prefix = String(item?.codePrefix ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || name.slice(0, 3).toUpperCase();
      const levels = Array.isArray(item?.levels)
        ? item.levels.map((l) => String(l).toLowerCase()).filter((l) => ['inicial', 'primaria', 'secundaria'].includes(l))
        : [];
      list.push({
        id,
        name,
        codePrefix: prefix || 'MAT',
        color: /^#([0-9a-fA-F]{6})$/.test(String(item?.color ?? '')) ? String(item.color) : '#003366',
        coverKey: String(item?.coverKey ?? 'general').trim() || 'general',
        levels: levels.length ? levels : ['primaria', 'secundaria'],
      });
    }
    return list;
  }

  private slug(name: string): string {
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || `materia-${Date.now().toString(36)}`;
  }
}
