/** Fila de unidad + materiales tal como la espera el front (estudiante / padre). */
export type PortalCourseUnitView = {
  id: string;
  /** Número en plan de estudios; `null` = carpeta de material (solo título, sin “01”). */
  number: number | null;
  title: string;
  description: string;
  isExpanded: boolean;
  materials: {
    id: string;
    name: string;
    type: string;
    size: string;
    date: string;
  }[];
};

export interface PortalUnitSource {
  id: string;
  name: string;
  description: string | null;
  order: number;
}

export interface PortalMaterialFileSource {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface PortalMaterialSource {
  id: string;
  title: string;
  description: string | null;
  unitId: string | null;
  createdAt: Date;
  files: PortalMaterialFileSource[];
}

function formatMaterialBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} KB`;
  return `${Math.round(n / (1024 * 102.4)) / 10} MB`;
}

function materialDisplayType(file: PortalMaterialFileSource): string {
  const m = (file.mimeType ?? '').toLowerCase();
  const fn = (file.filename ?? '').toLowerCase();
  if (m.includes('pdf') || fn.endsWith('.pdf')) return 'PDF';
  if (m.startsWith('image/')) return 'Imagen';
  if (m.startsWith('video/')) return 'Video';
  if (
    m.includes('word') ||
    m.includes('document') ||
    fn.endsWith('.doc') ||
    fn.endsWith('.docx')
  ) {
    return 'Documento';
  }
  return 'Otro';
}

function rowsForMaterialFiles(m: PortalMaterialSource): PortalCourseUnitView['materials'] {
  return m.files.map((f) => ({
    id: f.id,
    name: f.filename,
    type: materialDisplayType(f),
    size: formatMaterialBytes(f.size),
    date: m.createdAt.toLocaleDateString('es-PE'),
  }));
}

function rowsForMaterialsList(ms: PortalMaterialSource[]): PortalCourseUnitView['materials'] {
  const rows: PortalCourseUnitView['materials'] = [];
  for (const m of ms) {
    rows.push(...rowsForMaterialFiles(m));
  }
  return rows;
}

/**
 * Combina unidades del catálogo del curso con `Material` publicados en la asignación docente.
 * Cada carpeta de material (`Material` sin `unitId` del catálogo) aparece como bloque propio con su título.
 * Cada ítem descargable usa el id del **FileObject** (coincide con `GET .../materials/:id/download`).
 */
export function buildPortalCourseUnitsView(
  units: PortalUnitSource[],
  materials: PortalMaterialSource[],
  _assignmentId: string,
): PortalCourseUnitView[] {
  const unitIds = new Set(units.map((u) => u.id));
  const bucket = new Map<string, PortalMaterialSource[]>();
  for (const u of units) {
    bucket.set(u.id, []);
  }
  const loose: PortalMaterialSource[] = [];

  for (const m of materials) {
    if (m.unitId && unitIds.has(m.unitId)) {
      bucket.get(m.unitId)!.push(m);
    } else {
      loose.push(m);
    }
  }

  loose.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  const uiUnits: PortalCourseUnitView[] = units.map((u) => ({
    id: u.id,
    number: u.order,
    title: u.name,
    description: u.description ?? '',
    isExpanded: false,
    materials: rowsForMaterialsList(bucket.get(u.id) ?? []),
  }));

  for (const m of loose) {
    uiUnits.push({
      id: `mat-${m.id}`,
      number: null,
      title: m.title,
      description: (m.description ?? '').trim(),
      isExpanded: false,
      materials: rowsForMaterialFiles(m),
    });
  }

  return uiUnits;
}
