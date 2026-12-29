type Env = Record<string, string | undefined>;

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * El seed crea cuentas de prueba y reescribe la contraseña de las que ya existan con el mismo
 * usuario (por ejemplo s2026001). Contra una base real dejaría entrar a cualquiera.
 */
export function assertSeedTarget(env: Env): void {
  if (env.SEED_ALLOW_REMOTE === 'true') return;
  if (env.NODE_ENV === 'production') {
    throw new Error('El seed no se ejecuta con NODE_ENV=production.');
  }
  let host = '';
  try {
    host = new URL(env.DATABASE_URL ?? '').hostname;
  } catch {
    throw new Error('Falta DATABASE_URL o no es válida.');
  }
  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(
      `El seed solo se ejecuta contra una base local y DATABASE_URL apunta a "${host}". ` +
        'Si de verdad es una base de pruebas remota, usa SEED_ALLOW_REMOTE=true.',
    );
  }
}

/** Contraseña de las cuentas de prueba: la de SEED_PASSWORD o una aleatoria en cada ejecución. */
export function demoPassword(env: Env, random: () => string): string {
  const chosen = env.SEED_PASSWORD?.trim();
  if (!chosen) return `Sml-${random()}`;
  if (chosen.length < 8 || /^\d+$/.test(chosen)) {
    throw new Error(
      'SEED_PASSWORD debe tener al menos 8 caracteres y alguna letra.',
    );
  }
  return chosen;
}
