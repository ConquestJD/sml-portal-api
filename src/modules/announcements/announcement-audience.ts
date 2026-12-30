import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { loadVisibleAssignmentIds } from '../student-portal/student-course-access.helper';

/** Ya publicado y sin caducar. */
export function publishedNow(now = new Date()): Prisma.AnnouncementWhereInput {
  return {
    AND: [
      { OR: [{ publishedAt: null }, { publishedAt: { lte: now } }] },
      { OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] },
    ],
  };
}

/** Comunicados vigentes para alumnos o padres: los generales y los de los cursos indicados. */
export function familyAudience(
  role: 'STUDENT' | 'PARENT',
  assignmentIds: string[],
): Prisma.AnnouncementWhereInput {
  return {
    AND: [
      publishedNow(),
      { targetRoles: { has: role } },
      { OR: [{ teacherAssignmentId: null }, { teacherAssignmentId: { in: assignmentIds } }] },
    ],
  };
}

/** Comunicados que le tocan a cada usuario. Lo usan el listado, el detalle, la descarga y los paneles. */
export async function audienceFor(
  prisma: PrismaService,
  userId: string,
  role: string,
): Promise<Prisma.AnnouncementWhereInput> {
  if (role === 'STUDENT') {
    const student = await prisma.student.findUnique({ where: { userId } });
    return familyAudience('STUDENT', student ? await loadVisibleAssignmentIds(prisma, student) : []);
  }
  if (role === 'PARENT') {
    const children = await prisma.student.findMany({
      where: { parentLinks: { some: { parent: { userId } } } },
    });
    const ids = await Promise.all(children.map((child) => loadVisibleAssignmentIds(prisma, child)));
    return familyAudience('PARENT', [...new Set(ids.flat())]);
  }
  if (role === 'TEACHER') {
    return { AND: [publishedNow(), { OR: [{ targetRoles: { has: 'TEACHER' } }, { authorId: userId }] }] };
  }
  return { AND: [publishedNow(), { targetRoles: { has: role } }] };
}

/**
 * Lo que un usuario puede abrir por su id. La administración, todo. El profesor, además de lo que
 * recibe, lo que escribió y lo de sus cursos, aunque todavía no se haya publicado.
 */
export async function readableBy(
  prisma: PrismaService,
  userId: string,
  role: string,
): Promise<Prisma.AnnouncementWhereInput> {
  if (role === 'ADMIN') return {};
  const audience = await audienceFor(prisma, userId, role);
  if (role !== 'TEACHER') return audience;
  return { OR: [audience, { authorId: userId }, { teacherAssignment: { teacher: { userId } } }] };
}
