import { Prisma } from '@prisma/client';

/**
 * Lo que un profesor ve de un alumno. Quedan fuera a propósito el DNI, la dirección y los
 * datos médicos: solo los necesita la administración.
 */
export const STUDENT_FOR_TEACHER = {
  id: true,
  studentCode: true,
  grade: true,
  level: true,
  status: true,
  user: {
    select: { firstName: true, lastName: true, email: true, avatarUrl: true },
  },
} satisfies Prisma.StudentSelect;
