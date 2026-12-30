import { loadStudentCourseAccess } from './student-course-access.helper';
import { StudentPortalService } from './student-portal.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { MessagingService } from '../messaging/messaging.service';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

const student = { id: 's1', grade: '1ro Primaria', level: 'Primaria', status: 'ACTIVE' as const };
const section = { grade: '1ro Primaria', level: 'Primaria' };
const enrollment = (status: string) => ({ status, sectionId: 'sec1', academicYearId: 'y1', section });

const build = (enrollments: unknown[]): any => ({
  student: {
    findUnique: jest.fn().mockResolvedValue(student),
    findMany: jest.fn().mockResolvedValue([student]),
  },
  enrollment: { findMany: jest.fn().mockResolvedValue(enrollments) },
  teacherAssignment: {
    findMany: jest.fn().mockResolvedValue([{ id: 'a1' }]),
    findFirst: jest.fn().mockResolvedValue({ id: 'a1' }),
  },
  task: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
  announcement: { findFirst: jest.fn().mockResolvedValue(null) },
  fileObject: { findFirst: jest.fn().mockResolvedValue(null) },
  parent: { findUnique: jest.fn().mockResolvedValue({ id: 'padre-de-la-sesion' }) },
  teacher: { findUnique: jest.fn().mockResolvedValue({ id: 'profesor-de-la-sesion' }) },
  conversation: { create: jest.fn().mockResolvedValue({ id: 'c1' }) },
});

describe('Qué cursos ve un alumno', () => {
  const sees = async (enrollments: unknown[], status: any = 'ACTIVE') =>
    (await loadStudentCourseAccess(build(enrollments), { ...student, status })).visibleWhere !== null;

  it('los ve con matrícula activa o si nunca se le registró una', async () => {
    expect(await sees([enrollment('ACTIVE')])).toBe(true);
    expect(await sees([])).toBe(true);
    expect(await sees([enrollment('ACTIVE'), enrollment('WITHDRAWN')])).toBe(true);
    expect(await sees([enrollment('COMPLETED')])).toBe(true);
  });

  it('no los ve si se retiró o se trasladó, aunque terminara años anteriores', async () => {
    expect(await sees([enrollment('WITHDRAWN')])).toBe(false);
    expect(await sees([enrollment('TRANSFERRED'), enrollment('COMPLETED')])).toBe(false);
    expect(await sees([enrollment('ACTIVE')], 'WITHDRAWN')).toBe(false);
  });
});

describe('Tareas del alumno', () => {
  it('pedir un curso no sustituye a los permitidos y nunca salen borradores', async () => {
    const prisma = build([enrollment('ACTIVE')]);
    await new StudentPortalService(prisma, {} as any, {} as any).getTasks('u1', { courseId: 'ajeno' });
    const { where } = prisma.task.findMany.mock.calls[0][0];
    expect(where.teacherAssignment.AND).toHaveLength(2);
    expect(where.teacherAssignment.AND[0]).toMatchObject({ OR: expect.any(Array) });
    expect(where.teacherAssignment.AND[1]).toEqual({ id: 'ajeno' });
    expect(where.status).toEqual({ in: ['PUBLISHED', 'CLOSED'] });
  });

  it('un borrador no se puede abrir ni entregar', async () => {
    const prisma = build([enrollment('ACTIVE')]);
    const service = new StudentPortalService(prisma, {} as any, {} as any);
    await expect(service.getTask('u1', 't1')).rejects.toThrow('Task not found');
    await expect(service.submitTask('u1', 't1', 'hola')).rejects.toThrow('Task not found');
    await expect(service.downloadTaskMaterial('u1', 't1', 'f1')).rejects.toThrow('Task not found');
    for (const [{ where }] of prisma.task.findFirst.mock.calls) {
      expect(where.status).toEqual({ in: ['PUBLISHED', 'CLOSED'] });
    }
  });
});

describe('Comunicados', () => {
  it('el detalle, la lectura y la descarga comprueban a quién va dirigido', async () => {
    const prisma = build([enrollment('ACTIVE')]);
    const service = new AnnouncementsService(prisma, {} as any, {} as any);
    await expect(service.findOne('n1', 'u1', 'STUDENT')).rejects.toThrow('Announcement not found');
    await expect(service.markRead('n1', 'u1', 'STUDENT')).rejects.toThrow('Announcement not found');
    await expect(service.downloadAttachment('n1', 'f1', 'u1', 'STUDENT')).rejects.toThrow('File not found');
    const filters = [
      ...prisma.announcement.findFirst.mock.calls.map(([q]: any) => q.where),
      prisma.fileObject.findFirst.mock.calls[0][0].where.announcement,
    ];
    expect(filters).toHaveLength(3);
    for (const where of filters) {
      expect(where.AND[0]).toEqual({ id: 'n1' });
      expect(where.AND[1].AND).toContainEqual({ targetRoles: { has: 'STUDENT' } });
      expect(JSON.stringify(where)).toContain('publishedAt');
    }
  });
});

describe('Conversaciones', () => {
  it('quien la crea participa con su identidad, no con la que envía', async () => {
    const prisma = build([enrollment('ACTIVE')]);
    const service = new MessagingService(prisma);
    await service.createConversation('u1', 'PARENT', { teacherId: 't1', parentId: 'otro-padre' });
    await service.createConversation('u2', 'TEACHER', { teacherId: 'otro-profesor', parentId: 'p1' });
    const people = prisma.conversation.create.mock.calls.map(([q]: any) => q.data.participants.create);
    expect(people).toEqual([
      [{ teacherId: 't1' }, { parentId: 'padre-de-la-sesion' }],
      [{ teacherId: 'profesor-de-la-sesion' }, { parentId: 'p1' }],
    ]);
  });

  it('exige que el profesor dé clase a un hijo del apoderado', async () => {
    const prisma = build([enrollment('ACTIVE')]);
    prisma.teacherAssignment.findFirst.mockResolvedValue(null);
    await expect(
      new MessagingService(prisma).createConversation('u1', 'PARENT', { teacherId: 't9' }),
    ).rejects.toThrow('no dicta');
    expect(prisma.conversation.create).not.toHaveBeenCalled();
  });
});
