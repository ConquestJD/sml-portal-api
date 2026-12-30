import { TeacherPortalService } from './teacher-portal.service';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

const graded = {
  id: 'sub1',
  taskId: 'k1',
  studentId: 's1',
  status: 'GRADED',
  score: 15,
  feedback: 'Bien',
  gradedAt: new Date(),
  submittedAt: new Date(),
  submitCount: 1,
  content: null,
  attachments: [{ id: 'f1' }],
};

/** Cada tabla devuelve su fila solo si la consulta pide exactamente el curso, examen o tarea de la fila. */
function build(submission: any = graded) {
  const found = (row: any, matches: (where: any) => boolean) =>
    jest.fn(({ where }: any) => Promise.resolve(matches(where) ? row : null));
  const prisma: any = {
    teacher: { findUnique: jest.fn(({ where }: any) => Promise.resolve({ id: where.userId })) },
    teacherAssignment: {
      findFirst: found({ id: 'a1' }, (w) => ['a1', 'a2'].includes(w.id) && w.teacherId === 't1' && w.isActive),
    },
    grade: {
      findFirst: found({ id: 'g1' }, (w) => w.id === 'g1' && w.teacherAssignmentId === 'a1'),
      delete: jest.fn(),
    },
    examScore: {
      findFirst: found(
        { id: 'es1' },
        (w) => w.examId === 'e1' && w.studentId === 's1' && w.exam.teacherAssignmentId === 'a1',
      ),
      delete: jest.fn(),
    },
    task: {
      findFirst: found({ id: 'k1' }, (w) => ['k1', 'k2'].includes(w.id) && w.teacherAssignmentId === 'a1'),
    },
    submission: {
      findFirst: found(submission, (w) => w.id === 'sub1' && w.taskId === 'k1'),
      update: jest.fn(({ data }: any) => Promise.resolve({ ...submission, ...data })),
      delete: jest.fn(),
    },
  };
  const written = () =>
    [prisma.grade.delete, prisma.examScore.delete, prisma.submission.update, prisma.submission.delete].some(
      (fn) => fn.mock.calls.length > 0,
    );
  return { prisma, written, service: new TeacherPortalService(prisma, {} as any, {} as any) };
}

describe('Borrar notas', () => {
  it('borra la nota del bimestre y la del examen', async () => {
    const { prisma, service } = build();
    await expect(service.deleteGrade('t1', 'a1', 'g1')).resolves.toEqual({ deleted: true });
    await expect(service.deleteExamScore('t1', 'a1', 'e1', 's1')).resolves.toEqual({ deleted: true });
    expect(prisma.grade.delete).toHaveBeenCalledWith({ where: { id: 'g1' } });
    expect(prisma.examScore.delete).toHaveBeenCalledWith({ where: { id: 'es1' } });
  });

  it('quita la calificación de una entrega y la conserva con sus archivos', async () => {
    const { prisma, service } = build();
    const result = await service.deleteSubmissionGrade('t1', 'a1', 'k1', 'sub1');
    expect(prisma.submission.update.mock.calls[0][0].data).toEqual({
      score: null,
      feedback: null,
      gradedAt: null,
      status: 'SUBMITTED',
    });
    expect(result).toMatchObject({ id: 'sub1', submittedAt: graded.submittedAt, attachments: [{ id: 'f1' }] });
    expect(prisma.submission.delete).not.toHaveBeenCalled();
  });

  it('borra la fila de una tarea en clase que solo existía por la nota', async () => {
    const { prisma, service } = build({ ...graded, submittedAt: null, submitCount: 0, attachments: [] });
    await expect(service.deleteSubmissionGrade('t1', 'a1', 'k1', 'sub1')).resolves.toMatchObject({
      id: null,
      studentId: 's1',
      status: 'PENDING',
      score: null,
      feedback: null,
      gradedAt: null,
    });
    expect(prisma.submission.delete).toHaveBeenCalledWith({ where: { id: 'sub1' } });
  });

  it('responde 404 si la entrega no tiene nota', async () => {
    const { written, service } = build({ ...graded, status: 'SUBMITTED', score: null, gradedAt: null });
    await expect(service.deleteSubmissionGrade('t1', 'a1', 'k1', 'sub1')).rejects.toMatchObject({ status: 404 });
    expect(written()).toBe(false);
  });

  it('otro profesor recibe 403 y no borra nada', async () => {
    const { written, service } = build();
    for (const attempt of [
      service.deleteGrade('t2', 'a1', 'g1'),
      service.deleteExamScore('t2', 'a1', 'e1', 's1'),
      service.deleteSubmissionGrade('t2', 'a1', 'k1', 'sub1'),
    ]) {
      await expect(attempt).rejects.toMatchObject({ status: 403 });
    }
    expect(written()).toBe(false);
  });

  it('una nota de otro curso, examen o tarea responde 404 y no se borra', async () => {
    const { written, service } = build();
    for (const attempt of [
      service.deleteGrade('t1', 'a2', 'g1'),
      service.deleteExamScore('t1', 'a2', 'e1', 's1'),
      service.deleteExamScore('t1', 'a1', 'e2', 's1'),
      service.deleteExamScore('t1', 'a1', 'e1', 's2'),
      service.deleteSubmissionGrade('t1', 'a2', 'k1', 'sub1'),
      service.deleteSubmissionGrade('t1', 'a1', 'k2', 'sub1'),
    ]) {
      await expect(attempt).rejects.toMatchObject({ status: 404 });
    }
    expect(written()).toBe(false);
  });
});
