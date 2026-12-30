import { AcademicYear, AcademicYearStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const ACADEMIC_YEAR_LOCK = 7_240_502;

const BIMESTERS = [
  { name: 'I Bimestre', start: '03-01', end: '04-30' },
  { name: 'II Bimestre', start: '05-01', end: '06-30' },
  { name: 'III Bimestre', start: '07-15', end: '09-30' },
  { name: 'IV Bimestre', start: '10-01', end: '12-20' },
];

/** Bimestres habituales; el primero y el último se ajustan al inicio y al fin del año. */
function defaultPeriods(year: AcademicYear) {
  const calendarYear = year.startDate.getUTCFullYear();
  const periods = BIMESTERS.map((b, i) => ({
    academicYearId: year.id,
    name: b.name,
    startDate: new Date(`${calendarYear}-${b.start}`),
    endDate: new Date(`${calendarYear}-${b.end}`),
    order: i + 1,
  }));
  const first = periods[0];
  const last = periods[periods.length - 1];
  if (year.startDate < first.endDate) first.startDate = year.startDate;
  if (year.endDate > last.startDate) last.endDate = year.endDate;
  return periods;
}

/**
 * Guarda un año lectivo. Si queda activo, cierra los demás y crea sus bimestres si no tiene
 * ninguno, todo en la misma transacción. El bloqueo evita que dos cambios a la vez dejen dos activos.
 */
export function saveAcademicYear(
  prisma: PrismaService,
  write: (tx: Prisma.TransactionClient) => Promise<AcademicYear>,
): Promise<AcademicYear> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACADEMIC_YEAR_LOCK})`;
    const year = await write(tx);
    if (year.status !== AcademicYearStatus.ACTIVE) return year;

    await tx.academicYear.updateMany({
      where: { id: { not: year.id }, status: AcademicYearStatus.ACTIVE },
      data: { status: AcademicYearStatus.CLOSED },
    });
    if ((await tx.period.count({ where: { academicYearId: year.id } })) === 0) {
      await tx.period.createMany({ data: defaultPeriods(year) });
    }
    return year;
  });
}

/**
 * Crea el año del calendario (marzo a diciembre) solo si la base no tiene ninguno.
 * A partir de ahí el año activo lo decide el administrador: nunca cambia por la fecha.
 */
export async function ensureInitialAcademicYear(prisma: PrismaService): Promise<void> {
  if ((await prisma.academicYear.count()) > 0) return;

  const name = String(new Date().getUTCFullYear());
  await saveAcademicYear(prisma, async (tx) => {
    // Otra copia de la API pudo crearlo mientras esta esperaba el bloqueo.
    const existing = await tx.academicYear.findFirst({ orderBy: { startDate: 'desc' } });
    if (existing) return existing;
    return tx.academicYear.create({
      data: {
        name,
        startDate: new Date(`${name}-03-01`),
        endDate: new Date(`${name}-12-20`),
        status: AcademicYearStatus.ACTIVE,
      },
    });
  });
}
