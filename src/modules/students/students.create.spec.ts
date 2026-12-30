import { StudentsService } from './students.service';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

// Así llega un dato repetido con el adaptador de PostgreSQL.
const duplicate = (index: string) =>
  Object.assign(new Error('Unique constraint failed'), {
    name: 'PrismaClientKnownRequestError',
    code: 'P2002',
    meta: { driverAdapterError: { cause: { constraint: { index } } } },
  });
const dto: any = { firstName: 'Ana', lastName: 'Ficticia', dni: '70000001', grade: '1ro Primaria' };

function build() {
  const usernames: string[] = [];
  const prisma: any = {
    academicYear: { findFirst: jest.fn().mockResolvedValue({ id: 'y1' }) },
    role: { findUnique: jest.fn().mockResolvedValue({ id: 'r1' }) },
    student: { findMany: jest.fn().mockResolvedValue([]) },
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(() => Promise.resolve(usernames.map((username) => ({ username })))),
      create: jest.fn(),
    },
  };
  const service = new StudentsService(prisma, {} as any, {} as any);
  const enroll = jest.spyOn(service as any, 'enrollNewStudent').mockResolvedValue({ id: 's1' });
  return { prisma, service, enroll, usernames };
}

describe('Alta de alumnos', () => {
  it.each(['User_username_key', 'Student_studentCode_key'])(
    'si otra alta se lleva el código (%s), usa el siguiente',
    async (index) => {
      const { prisma, service, enroll, usernames } = build();
      prisma.user.create.mockImplementationOnce(({ data }: any) => {
        usernames.push(data.username);
        return Promise.reject(duplicate(index));
      });
      await service.create(dto);
      const [first, second] = prisma.user.create.mock.calls.map(([q]: any) => q.data.username);
      expect(second).not.toBe(first);
      expect(enroll.mock.calls[0][0]).toBe(second);
    },
  );

  it('no reintenta si lo repetido es el DNI', async () => {
    const { prisma, service } = build();
    prisma.user.create.mockRejectedValue(duplicate('Student_dni_key'));
    await expect(service.create(dto)).rejects.toMatchObject({ code: 'P2002' });
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
  });

  it('se rinde con un aviso claro si el código sigue ocupado', async () => {
    const { prisma, service } = build();
    prisma.user.create.mockRejectedValue(duplicate('User_username_key'));
    await expect(service.create(dto)).rejects.toThrow('No se pudo asignar un código de alumno');
    expect(prisma.user.create).toHaveBeenCalledTimes(5);
  });
});
