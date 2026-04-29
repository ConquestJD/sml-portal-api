import { Prisma } from '@prisma/client';

export type EnrollmentForCourseAccess = {
  sectionId: string;
  academicYearId: string;
  section: { grade: string | null; level: string | null };
};

/**
 * Visibilidad de cursos del alumno:
 * 1) Misma sección que la matrícula (`sectionId`).
 * 2) Mismo grado en la sección del docente **o** en el catálogo del curso, alineado al año
 *    académico de la matrícula (vía `TeacherAssignment.academicYearId`, nulo, **o** año de la
 *    sección de la asignación). Así se evita lista vacía cuando la asignación usa otra fila
 *    `Section` u otro año que la matrícula pero el grado coincide.
 *
 * El nivel (level) es opcional: si difiere o viene vacío en la asignación, no bloquea el acceso.
 */
export function buildTeacherAssignmentAccessFilter(
  enrollment: EnrollmentForCourseAccess,
  studentGrade: string | null | undefined,
  studentLevel: string | null | undefined,
): Prisma.TeacherAssignmentWhereInput {
  const grade = (enrollment.section.grade ?? studentGrade ?? '').trim();
  const level = (enrollment.section.level ?? studentLevel ?? '').trim();

  if (!grade) {
    return { isActive: true, sectionId: enrollment.sectionId };
  }

  const yearAligned: Prisma.TeacherAssignmentWhereInput = {
    OR: [
      { academicYearId: enrollment.academicYearId },
      { academicYearId: null },
      { section: { academicYearId: enrollment.academicYearId } },
    ],
  };

  const sameGrade: Prisma.TeacherAssignmentWhereInput = {
    OR: [
      { section: { grade: { equals: grade, mode: 'insensitive' } } },
      { course: { grade: { equals: grade, mode: 'insensitive' } } },
    ],
  };

  const andParts: Prisma.TeacherAssignmentWhereInput[] = [yearAligned, sameGrade];

  if (level) {
    andParts.push({
      OR: [
        { section: { level: { equals: level, mode: 'insensitive' } } },
        { course: { level: { equals: level, mode: 'insensitive' } } },
        { section: { level: null } },
        { course: { level: null } },
      ],
    });
  }

  return {
    isActive: true,
    OR: [{ sectionId: enrollment.sectionId }, { AND: andParts }],
  };
}

/**
 * Misma regla que el listado de alumnos del portal docente (`getCourseStudents`): el docente ve alumnos por
 * `Student.grade` / `Student.level` alineados a `assignment.course.grade ?? section.grade` y
 * nivel análogo. El portal alumno debe listar asignaciones que pasarían ese criterio aunque no
 * exista fila en `Enrollment` o la sección de matrícula no coincida.
 *
 * - Grado efectivo del curso: `course.grade` si está definido; si no, `section.grade`.
 * - Nivel efectivo: `course.level` si está definido; si no, `section.level`.
 * - Si el alumno no tiene nivel, solo coinciden asignaciones sin nivel definido en curso ni sección.
 */
export function buildTeacherAssignmentProfileMatchFilter(
  student: { grade: string | null | undefined; level: string | null | undefined },
): Prisma.TeacherAssignmentWhereInput | null {
  const g = (student.grade ?? '').trim();
  if (!g) return null;

  const lv = (student.level ?? '').trim();

  const gradeMatch: Prisma.TeacherAssignmentWhereInput = {
    OR: [
      { AND: [{ course: { grade: { not: null } } }, { course: { grade: { equals: g, mode: 'insensitive' } } }] },
      { AND: [{ course: { grade: null } }, { section: { grade: { equals: g, mode: 'insensitive' } } }] },
    ],
  };

  const andParts: Prisma.TeacherAssignmentWhereInput[] = [gradeMatch];

  if (lv) {
    andParts.push({
      OR: [
        { AND: [{ course: { level: { not: null } } }, { course: { level: { equals: lv, mode: 'insensitive' } } }] },
        { AND: [{ course: { level: null } }, { section: { level: { equals: lv, mode: 'insensitive' } } }] },
        { AND: [{ course: { level: null } }, { section: { level: null } }] },
      ],
    });
  } else {
    andParts.push({
      AND: [{ course: { level: null } }, { section: { level: null } }],
    });
  }

  return { isActive: true, AND: andParts };
}

/** Unión: matrícula activa (si hay) + criterio de perfil como en el portal del profesor. */
export function buildStudentVisibleAssignmentsWhere(
  enrollment: EnrollmentForCourseAccess | null,
  student: { grade: string | null | undefined; level: string | null | undefined },
): Prisma.TeacherAssignmentWhereInput | null {
  const branches: Prisma.TeacherAssignmentWhereInput[] = [];

  if (enrollment) {
    branches.push(buildTeacherAssignmentAccessFilter(enrollment, student.grade, student.level));
  }

  const profile = buildTeacherAssignmentProfileMatchFilter(student);
  if (profile) {
    branches.push(profile);
  }

  if (!branches.length) return null;
  if (branches.length === 1) return branches[0];
  return { OR: branches };
}
