import { AcademicYearsService } from './academic-years.service';
import { AuthService } from '../auth/auth.service';
import { StudentsService } from '../students/students.service';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const year = (name: string, status: string) => ({
  id: `y${name}`,
  name,
  status,
  startDate: day(`${name}-03-01`),
  endDate: day(`${name}-12-20`),
});
const active = (years: any[]) => years.filter((y) => y.status === 'ACTIVE').map((y) => y.name);

/** Base en memoria con lo justo para los años, sus bimestres y el listado de alumnos. */
function build(years: any[], students: any[] = []) {
  const periods: any[] = [];
  const matches = (row: any, where: any = {}) =>
    Object.entries(where).every(([key, value]: [string, any]) =>
      value && typeof value === 'object' ? row[key] !== value.not : row[key] === value,
    );
  const prisma: any = {
    academicYear: {
      count: jest.fn(() => Promise.resolve(years.length)),
      findMany: jest.fn(() => Promise.resolve(years)),
      findFirst: jest.fn(({ where }: any) => Promise.resolve(years.find((y) => matches(y, where)) ?? null)),
      findUnique: jest.fn(({ where }: any) => Promise.resolve(years.find((y) => matches(y, where)) ?? null)),
      create: jest.fn(({ data }: any) => {
        const row = { id: `y${data.name}`, ...data, status: data.status ?? 'UPCOMING' };
        years.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: any) =>
        Promise.resolve(Object.assign(years.find((y) => matches(y, where)), data)),
      ),
      updateMany: jest.fn(({ where, data }: any) => {
        years.filter((y) => matches(y, where)).forEach((y) => Object.assign(y, data));
        return Promise.resolve();
      }),
    },
    period: {
      count: jest.fn(({ where }: any) => Promise.resolve(periods.filter((p) => matches(p, where)).length)),
      createMany: jest.fn(({ data }: any) => Promise.resolve(periods.push(...data))),
    },
    student: {
      findMany: jest.fn(() => Promise.resolve(students)),
      count: jest.fn(() => Promise.resolve(students.length)),
      findUnique: jest.fn(({ where }: any) => Promise.resolve(students.find((s) => matches(s, where)) ?? null)),
      update: jest.fn(),
    },
    enrollment: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    section: { findFirst: jest.fn(), create: jest.fn() },
    payment: {
      findMany: jest.fn(() => Promise.resolve([])),
      createMany: jest.fn(),
      updateMany: jest.fn(() => Promise.resolve({ count: 0 })),
    },
    studentParent: { findMany: jest.fn(() => Promise.resolve([])) },
    appSetting: { findUnique: jest.fn(() => Promise.resolve(null)) },
    role: { count: jest.fn(() => Promise.resolve(5)) },
    user: { count: jest.fn(() => Promise.resolve(1)), create: jest.fn(), update: jest.fn() },
    $executeRaw: jest.fn(),
    $transaction: jest.fn((run: any) => (Array.isArray(run) ? Promise.all(run) : run(prisma))),
  };
  const none = {} as any;
  return {
    prisma,
    years,
    periods,
    auth: new AuthService(prisma, none, none, none, none),
    academicYears: new AcademicYearsService(prisma),
    students: new StudentsService(prisma, none, none),
  };
}

afterEach(() => jest.useRealTimers());
const setDate = (iso: string) => jest.useFakeTimers({ now: new Date(iso) });

describe('Cambio de año', () => {
  describe.each(['2026-12-31T23:59:00Z', '2027-01-01T00:01:00Z', '2027-03-15T15:00:00Z'])('el %s', (now) => {
    beforeEach(() => setDate(now));

    it('arrancar y consultar no cambia años, matrículas ni pagos', async () => {
      const student = { id: 's1', status: 'ACTIVE', grade: '1ro Primaria', level: 'Primaria', enrollments: [] };
      const { prisma, years, auth, academicYears, students } = build(
        [year('2026', 'ACTIVE'), year('2025', 'CLOSED')],
        [student],
      );
      const before = JSON.stringify(years);
      for (let i = 0; i < 3; i++) {
        await auth.onApplicationBootstrap();
        await academicYears.findAll();
        const list = await students.findAll({});
        expect(list.meta.academicYear).toMatchObject({ name: '2026' });
      }
      expect(JSON.stringify(years)).toBe(before);
      for (const write of [
        prisma.academicYear.create,
        prisma.academicYear.update,
        prisma.academicYear.updateMany,
        prisma.period.createMany,
        prisma.enrollment.create,
        prisma.section.create,
        prisma.student.update,
        prisma.payment.createMany,
      ]) {
        expect(write).not.toHaveBeenCalled();
      }
    });

    it('un alumno nuevo se matricula en el año activo', async () => {
      const { prisma, students } = build([year('2027', 'UPCOMING'), year('2026', 'ACTIVE')]);
      prisma.section.findFirst.mockResolvedValue({ id: 'sec1' });
      prisma.enrollment.create.mockResolvedValue({ enrolledAt: new Date() });
      await students.ensureCurrentYearEnrollment('s1', '1ro Primaria', 'Primaria');
      expect(prisma.enrollment.create.mock.calls[0][0].data).toMatchObject({ academicYearId: 'y2026' });
    });
  });

  it('reactivar a un suspendido solo le devuelve el acceso', async () => {
    const student = { id: 's1', userId: 'u1', status: 'SUSPENDED', grade: '1ro Primaria', enrollments: [] };
    const { prisma, students } = build([year('2027', 'ACTIVE'), year('2026', 'CLOSED')], [student]);
    await students.updateAccountStatus('s1', 'ACTIVE');
    expect(prisma.student.update.mock.calls.map(([q]: any) => q.data)).toEqual([{ status: 'ACTIVE', suspendedAt: null }]);
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { status: 'ACTIVE' } });
    for (const write of [prisma.enrollment.create, prisma.section.create, prisma.payment.createMany]) {
      expect(write).not.toHaveBeenCalled();
    }
  });

  it('si no queda ningún año activo, no reabre ninguno ni registra alumnos a medias', async () => {
    setDate('2027-01-10T15:00:00Z');
    const { prisma, years, auth, academicYears, students } = build([year('2026', 'CLOSED')]);
    await auth.onApplicationBootstrap();
    await academicYears.findAll();
    expect(active(years)).toEqual([]);
    await expect(students.create({ grade: '1ro Primaria', dni: '70000001' } as any)).rejects.toThrow('año académico activo');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('una base sin años recibe el del calendario con sus bimestres, una sola vez', async () => {
    setDate('2027-01-01T00:01:00Z');
    const { years, periods, auth } = build([]);
    await auth.onApplicationBootstrap();
    await auth.onApplicationBootstrap();
    expect(years).toMatchObject([{ name: '2027', status: 'ACTIVE' }]);
    expect(periods.map((p) => p.order)).toEqual([1, 2, 3, 4]);
  });
});

describe('Abrir un año desde la pantalla de años', () => {
  const dto = { name: '2027', startDate: '2027-03-08', endDate: '2027-12-17' };

  it('al crearlo activo cierra los demás y crea sus bimestres', async () => {
    const { years, periods, academicYears } = build([year('2026', 'ACTIVE')]);
    await academicYears.create({ ...dto, status: 'ACTIVE' });
    expect(active(years)).toEqual(['2027']);
    expect(periods).toHaveLength(4);
    expect(periods.every((p) => p.academicYearId === 'y2027')).toBe(true);
    expect(periods[0]).toMatchObject({ startDate: day('2027-03-08'), endDate: day('2027-04-30') });
    expect(periods[3]).toMatchObject({ startDate: day('2027-10-01'), endDate: day('2027-12-17') });
  });

  it('al crearlo como próximo no toca el activo', async () => {
    const { years, periods, academicYears } = build([year('2026', 'ACTIVE')]);
    await academicYears.create({ ...dto, status: 'UPCOMING' });
    expect(active(years)).toEqual(['2026']);
    expect(periods).toHaveLength(0);
  });

  it('al activar uno existente cierra los demás y no repite sus bimestres', async () => {
    const { prisma, years, periods, academicYears } = build([year('2026', 'ACTIVE'), year('2027', 'UPCOMING')]);
    await academicYears.update('y2027', { status: 'ACTIVE' });
    await academicYears.update('y2027', { status: 'ACTIVE', name: '2027' });
    expect(years.map((y) => y.status)).toEqual(['CLOSED', 'ACTIVE']);
    expect(periods).toHaveLength(4);
    // Todo ocurre dentro de la transacción y después de tomar el bloqueo.
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.academicYear.update.mock.invocationCallOrder[0],
    );
  });
});
