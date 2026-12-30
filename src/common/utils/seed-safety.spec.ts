import { assertSeedTarget, demoPassword } from '../../../prisma/seed-safety';

describe('seed', () => {
  const local = 'postgresql://u:p@localhost:5432/sml';
  const remote = 'postgresql://u:p@postgres.railway.internal:5432/railway';

  it('solo acepta una base local', () => {
    expect(() => assertSeedTarget({ DATABASE_URL: local })).not.toThrow();
    expect(() => assertSeedTarget({ DATABASE_URL: remote })).toThrow(
      /postgres\.railway\.internal/,
    );
    expect(() =>
      assertSeedTarget({ DATABASE_URL: local, NODE_ENV: 'production' }),
    ).toThrow();
    expect(() => assertSeedTarget({})).toThrow();
    expect(() =>
      assertSeedTarget({ DATABASE_URL: remote, SEED_ALLOW_REMOTE: 'true' }),
    ).not.toThrow();
  });

  it('usa SEED_PASSWORD o genera una al azar', () => {
    expect(
      demoPassword({ SEED_PASSWORD: 'elegida-por-mi' }, () => 'azar'),
    ).toBe('elegida-por-mi');
    expect(demoPassword({}, () => 'azar')).toBe('Sml-azar');
    expect(() =>
      demoPassword({ SEED_PASSWORD: '12345678' }, () => 'azar'),
    ).toThrow();
  });
});
