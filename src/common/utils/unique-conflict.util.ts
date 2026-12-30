type UniqueConflict = {
  code?: string;
  meta?: { driverAdapterError?: { cause?: { constraint?: { index?: string; fields?: string[] } } } };
};

/**
 * Índice que rechazó un dato repetido, por ejemplo `Student_dni_key`. Vacío si el error es otro.
 * Con el adaptador de PostgreSQL, Prisma no rellena `meta.target`: el dato llega en su causa.
 */
export function duplicatedIndex(err: unknown): string {
  const { code, meta } = (err ?? {}) as UniqueConflict;
  if (code !== 'P2002') return '';
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  return constraint?.index ?? constraint?.fields?.join() ?? '';
}
