/** Prefijo de código de alumno: s + año, p. ej. `s2026`. */
export function studentCodePrefix(year = new Date().getFullYear()): string {
  return `s${year}`;
}

/**
 * Extrae el correlativo numérico de un código `sYYYYNNN`.
 * `s2026001` → 1; códigos que no coinciden con el prefijo → 0.
 */
export function parseStudentCodeSequence(code: string, prefix: string): number {
  const normalized = (code || '').trim().toLowerCase();
  if (!normalized.startsWith(prefix)) return 0;
  const n = parseInt(normalized.slice(prefix.length), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Formato `s2026001`: prefijo de año + correlativo de 3 dígitos (más si hace falta). */
export function formatStudentAccessCode(year: number, sequence: number): string {
  const seq = Math.max(1, sequence);
  const padded = String(seq).padStart(3, '0');
  return `${studentCodePrefix(year)}${padded}`;
}

export function nextSequenceFromCodes(codes: Array<string | null | undefined>, prefix: string): number {
  let max = 0;
  for (const code of codes) {
    if (!code) continue;
    const n = parseStudentCodeSequence(code, prefix);
    if (n > max) max = n;
  }
  return max + 1;
}
