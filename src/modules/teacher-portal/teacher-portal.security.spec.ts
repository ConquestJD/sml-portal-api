import { ValidationPipe } from '@nestjs/common';
import { TeacherPortalService } from './teacher-portal.service';
import { UpdateGradeDto } from './dto/update-grade.dto';
import { SaveAttendanceDto, SaveGradeDto, SaveGradesBulkDto } from './dto/teacher-portal.dto';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

const assignment = {
  id: 'a1',
  sectionId: 'sec1',
  course: { grade: '1ro Primaria', level: 'Primaria' },
  section: { grade: '1ro Primaria', level: 'Primaria' },
};

function build(overrides: Record<string, any> = {}) {
  const prisma: any = {
    teacher: { findUnique: jest.fn().mockResolvedValue({ id: 't1' }) },
    teacherAssignment: {
      findFirst: jest.fn().mockResolvedValue({ ...assignment, ...overrides }),
    },
    student: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    period: { findFirst: jest.fn().mockResolvedValue({ id: 'per1' }) },
    unit: { findFirst: jest.fn().mockResolvedValue(null) },
    exam: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', maxScore: 20 }) },
    task: {
      findFirst: jest.fn().mockResolvedValue({ id: 'k1', maxScore: 10, deliveryType: 'EN_CLASE' }),
      create: jest.fn(),
    },
    submission: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    attendance: { upsert: jest.fn() },
    examScore: { upsert: jest.fn() },
    $transaction: jest.fn(),
    grade: {
      upsert: jest.fn(),
      findFirst: jest.fn().mockResolvedValue({ id: 'g1' }),
      update: jest.fn().mockResolvedValue({ id: 'g1' }),
    },
  };
  return {
    prisma,
    service: new TeacherPortalService(prisma, {} as any, {} as any),
  };
}

describe('Portal del profesor', () => {
  it('editar una nota solo escribe la nota y el comentario', async () => {
    const { prisma, service } = build();
    const body: any = {
      score: 15,
      notes: 'bien',
      studentId: 'otro',
      teacherAssignment: { update: {} },
    };
    await service.updateGrade('u1', 'a1', 'g1', body);
    expect(prisma.grade.update).toHaveBeenCalledWith({
      where: { id: 'g1' },
      data: { score: 15, notes: 'bien' },
    });
  });

  it('la petición se rechaza si trae otros campos o una nota fuera de 0 a 20', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const check = (value: unknown) =>
      pipe.transform(value, { type: 'body', metatype: UpdateGradeDto });
    await expect(check({ score: 20, notes: 'ok' })).resolves.toMatchObject({
      score: 20,
    });
    await expect(
      check({ teacherAssignment: { update: {} } }),
    ).rejects.toThrow();
    await expect(check({ score: 21 })).rejects.toThrow();
    await expect(check({ score: { set: 5 } })).rejects.toThrow();
  });

  it('no guarda nada de alumnos que no están en su curso', async () => {
    const { prisma, service } = build();
    const record = { studentId: 'ajeno', score: 15 };
    const date = '2026-04-01';
    const attempts = [
      service.saveAttendance('u1', 'a1', [{ studentId: 'ajeno', date, status: 'ABSENT' }]),
      service.saveGrade('u1', 'a1', { ...record, periodId: 'per1' }),
      service.saveGradesBulk('u1', 'a1', { periodId: 'per1', records: [record] }),
      service.saveExamScores('u1', 'a1', 'e1', { records: [record] }),
      service.gradeStudentSubmission('u1', 'a1', 'k1', { studentId: 'ajeno', score: 5 }),
    ];
    for (const attempt of attempts) await expect(attempt).rejects.toThrow('no pertenecen a la nómina');
    for (const { upsert } of [prisma.attendance, prisma.grade, prisma.examScore]) {
      expect(upsert).not.toHaveBeenCalled();
    }
    expect(prisma.submission.create).not.toHaveBeenCalled();
  });

  it('la nota de una entrega no supera el puntaje de la tarea', async () => {
    const { prisma, service } = build();
    prisma.student.count.mockResolvedValue(1);
    await expect(service.gradeSubmission('u1', 'a1', 'k1', 'e1', { score: 11 })).rejects.toThrow('entre 0 y 10');
    const grade = (score: number) => service.gradeStudentSubmission('u1', 'a1', 'k1', { studentId: 's1', score });
    await expect(grade(11)).rejects.toThrow('entre 0 y 10');
    await grade(10);
    expect(prisma.submission.create).toHaveBeenCalledTimes(1);
  });

  it('una asignación desactivada ya no da acceso', async () => {
    const { prisma, service } = build();
    await service.getCourseStudents('u1', 'a1');
    expect(prisma.teacherAssignment.findFirst.mock.calls[0][0].where).toEqual({
      id: 'a1',
      teacherId: 't1',
      isActive: true,
    });
  });

  it('no acepta una unidad de otro curso en la tarea', async () => {
    const { prisma, service } = build();
    await expect(service.createTask('u1', 'a1', { title: 'T', unitId: 'ajena' })).rejects.toThrow('unidad');
    expect(prisma.task.create).not.toHaveBeenCalled();
  });

  it('valida cada registro de asistencia y de notas', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const check = (value: unknown, metatype: any) => pipe.transform(value, { type: 'body', metatype });
    const present = { studentId: 's1', date: '2026-04-01', status: 'PRESENT' };
    const grade = { studentId: 's1', score: 12.5 };
    await expect(check({ records: [present] }, SaveAttendanceDto)).resolves.toBeDefined();
    await expect(check({ periodId: 'p', records: [grade] }, SaveGradesBulkDto)).resolves.toBeDefined();
    for (const bad of [{}, { records: [] }, { records: [{ ...present, status: 'X' }] }, { records: [{ ...present, teacherId: 't' }] }]) {
      await expect(check(bad, SaveAttendanceDto)).rejects.toThrow();
    }
    await expect(check({ ...grade, periodId: 'p', score: 9999 }, SaveGradeDto)).rejects.toThrow();
    await expect(check({ periodId: 'p', records: [{ ...grade, score: -1 }] }, SaveGradesBulkDto)).rejects.toThrow();
  });

  it('los filtros no amplían los alumnos que ve el profesor', async () => {
    const { prisma, service } = build();
    await service.getCourseStudents('u1', 'a1', { grade: '5to Secundaria' });
    const { where, select } = prisma.student.findMany.mock.calls[0][0];
    expect(where.AND[0]).toMatchObject({
      grade: { equals: '1ro Primaria' },
      status: 'ACTIVE',
    });
    expect(where.AND[1]).toMatchObject({ grade: { equals: '5to Secundaria' } });
    for (const field of ['dni', 'address', 'medicalNotes', 'bloodType']) {
      expect(select).not.toHaveProperty(field);
    }
  });

  it('un curso sin grado se limita a los matriculados en su sección', async () => {
    const none = { grade: null, level: null };
    const { prisma, service } = build({ course: none, section: none });
    await service.getCourseStudents('u1', 'a1');
    expect(prisma.student.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      status: 'ACTIVE',
      enrollments: { some: { sectionId: 'sec1', status: 'ACTIVE' } },
    });
  });
});
