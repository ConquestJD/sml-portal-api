import { AcademicYearStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

function calendarYear(date = new Date()): number {
  return date.getFullYear();
}

function yearBounds(year: number) {
  return {
    name: String(year),
    startDate: new Date(`${year}-03-01`),
    endDate: new Date(`${year}-12-20`),
    periods: [
      { name: 'I Bimestre', startDate: `${year}-03-01`, endDate: `${year}-04-30`, order: 1 },
      { name: 'II Bimestre', startDate: `${year}-05-01`, endDate: `${year}-06-30`, order: 2 },
      { name: 'III Bimestre', startDate: `${year}-07-15`, endDate: `${year}-09-30`, order: 3 },
      { name: 'IV Bimestre', startDate: `${year}-10-01`, endDate: `${year}-12-20`, order: 4 },
    ],
  };
}

/** Garantiza el año lectivo del calendario actual (marzo–diciembre) y sus bimestres. */
export async function ensureDefaultAcademicYear(prisma: PrismaService) {
  const bounds = yearBounds(calendarYear());

  let year = await prisma.academicYear.findFirst({
    where: { name: bounds.name },
    orderBy: { startDate: 'desc' },
  });

  if (!year) {
    year = await prisma.academicYear.create({
      data: {
        name: bounds.name,
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        status: AcademicYearStatus.ACTIVE,
      },
    });
  } else if (year.status !== AcademicYearStatus.ACTIVE) {
    year = await prisma.academicYear.update({
      where: { id: year.id },
      data: { status: AcademicYearStatus.ACTIVE },
    });
  }

  await prisma.academicYear.updateMany({
    where: { id: { not: year.id }, status: AcademicYearStatus.ACTIVE },
    data: { status: AcademicYearStatus.CLOSED },
  });

  const periodCount = await prisma.period.count({ where: { academicYearId: year.id } });
  if (periodCount === 0) {
    await prisma.period.createMany({
      data: bounds.periods.map((p) => ({
        academicYearId: year.id,
        name: p.name,
        startDate: new Date(p.startDate),
        endDate: new Date(p.endDate),
        order: p.order,
      })),
    });
  }

  return year;
}
