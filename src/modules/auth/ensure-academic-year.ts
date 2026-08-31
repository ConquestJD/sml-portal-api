import { AcademicYearStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const YEAR_NAME = '2026';

const PERIODS = [
  { name: 'I Bimestre', startDate: '2026-03-01', endDate: '2026-04-30', order: 1 },
  { name: 'II Bimestre', startDate: '2026-05-01', endDate: '2026-06-30', order: 2 },
  { name: 'III Bimestre', startDate: '2026-07-15', endDate: '2026-09-30', order: 3 },
  { name: 'IV Bimestre', startDate: '2026-10-01', endDate: '2026-12-20', order: 4 },
];

/** Crea el año 2026 vigente y sus bimestres si faltan. */
export async function ensureDefaultAcademicYear(prisma: PrismaService): Promise<void> {
  let year = await prisma.academicYear.findFirst({
    where: { status: AcademicYearStatus.ACTIVE },
    orderBy: { startDate: 'desc' },
  });
  if (!year) {
    year = await prisma.academicYear.findFirst({ orderBy: { startDate: 'desc' } });
  }
  if (!year) {
    year = await prisma.academicYear.create({
      data: {
        name: YEAR_NAME,
        startDate: new Date('2026-03-01'),
        endDate: new Date('2026-12-20'),
        status: AcademicYearStatus.ACTIVE,
      },
    });
  }

  const periodCount = await prisma.period.count({ where: { academicYearId: year.id } });
  if (periodCount > 0) return;

  await prisma.period.createMany({
    data: PERIODS.map((p) => ({
      academicYearId: year.id,
      name: p.name,
      startDate: new Date(p.startDate),
      endDate: new Date(p.endDate),
      order: p.order,
    })),
  });
}
